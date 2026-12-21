/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * ============================================================================
 *  TegulaRenderLoop.js – Boucle de rendu et gestion énergétique pour Tegula3D
 *  Tegula – (c) 2025
 * ============================================================================
 *
 *  Rôle :
 *  ------
 *   - Exécuter la boucle principale requestAnimationFrame du moteur.
 *   - Piloter le SSE (Screen Space Error) adaptatif selon la vitesse caméra
 *     et l'état de chargement des tuiles.
 *   - Gérer les modes low-power et super-low-power pour réduire la
 *     consommation CPU/GPU lors des périodes d'inactivité.
 *   - Synchroniser les tuiles 3D, les layers visuels, les outils et le compas.
 *   - Gérer le chargement progressif et le masquage du logo de démarrage.
 *
 *  Contenu :
 *  ---------
 *   - class TegulaRenderLoop
 *       • constructor(viewer)
 *       • start()                       — initialise l'état interne et démarre la boucle
 *       • loop()                        — corps principal de la boucle RAF
 *       • setLowPowerMode(enabled)      — active/désactive le mode basse consommation
 *       • _enterSuperLow()              — bascule en mode super-basse consommation
 *       • _exitSuperLowAndWake(reason)  — sort du super-low et réveille le rendu
 *       • _isFrustumFullyReady() → boolean
 *       • getTileStats() → { downloading, parsing, visible }
 *       • getPotentialVisibleTiles() → number
 *
 *  Dépendances :
 *  -------------
 *   - Three.js
 *   - getModelSize, computeLoadingProgress (shared/Tileset.js)
 *   - travauxEnCours, resteDuTravail, enAttente (shared/FilesTuiles.js)
 *   - cadence des ombres (core/OmbreCadence.js)
 *   - réconciliation de la visibilité (core/Visibilite.js)
 *   - réglages d'essai lus dans l'adresse (shared/ReglagesEssai.js)
 *   - points d'accroche des modules (core/PointsDeBoucle.js, `v.boucle`)
 *
 *  Réexporte `differerOmbre`, `rendreOmbresDifferees`, `statsOmbre`,
 *  `basculeChangeLOmbre`, `ombreSuitLesBascules` et
 *  `installerEtalementBascules` pour les importateurs qui nomment la boucle.
 *
 *  Auteur :
 *   Olivier Bigot – Tegula
 *
 *  Licence : Mozilla Public License 2.0 (MPL-2.0), voir le fichier LICENSE.
 * ============================================================================
 */

import * as THREE from 'three';

/**
 * Duree pendant laquelle on refuse la mise en veille apres qu'un modele est
 * pret, TANT QUE l'utilisateur ne l'a pas manipule. Le plafond existe pour
 * qu'un onglet laisse ouvert et jamais touche finisse tout de meme par dormir.
 */
const GRACE_APRES_CHARGEMENT = 120000;
import { poserMaxJobs } from '../shared/Utils.js';
import { PointsDeBoucle } from './PointsDeBoucle.js';
import { travauxEnCours, resteDuTravail } from '../shared/FilesTuiles.js';
import { RegulateurSSE } from './RegulateurSSE.js';
import { regulerLeSeuil } from './AllegementGeste.js';
import { appliquerBorneSol } from '../tools/BorneSol.js';
import {
    navOmbreMouvement, rendreOmbresDifferees, statsOmbre, ombreSuitLesBascules,
} from './OmbreCadence.js';
import { reconcilierVisibilite } from './Visibilite.js';
import {
    _DIAG_MESURE, plafondCadence, _porteActive,
    _arretFilesActif, _ARRET_FILES_MS, plancherMaillage, intervalleParcours, filesAuRepos,
} from '../shared/ReglagesEssai.js';
import { rendreCouche } from './CouchesDeRendu.js';

// Réexports de transition : les importateurs nomment encore la boucle.
export {
    differerOmbre, rendreOmbresDifferees, statsOmbre, basculeChangeLOmbre, ombreSuitLesBascules,
} from './OmbreCadence.js';
export { installerEtalementBascules } from './Visibilite.js';

// ============================================================================
//  Cadences et objets de travail
// ============================================================================

/**
 * Plafond de la boucle, en images par seconde.
 *
 * ⚠️⚠️ **NE PAS CONFONDRE AVEC `REFERENCE_ZONE_FPS`.** Le plafond de la boucle
 * et l'étalon du classement en zones de chargement sont deux valeurs
 * distinctes (un seul champ faisait autrefois les deux). Le relever sans découpler aurait exigé 54 im/s pour la zone
 * « high » au lieu de 36, donc **resserré** les files alors qu'on cherchait à
 * les ouvrir.
 *
 * Relevé de 40 à 60 : rien ne justifiait de brider une machine capable de 60,
 * et le rendu ne coûte que 4 ms sur les 16,7 disponibles.
 */
const PLAFOND_BOUCLE_FPS = 60;

/**
 * Étalon du classement en zones de chargement (`low` / `mid` / `high`).
 *
 * ⚠️ **RESTE À 40**, la valeur contre laquelle les trois paliers de files ont
 * été calibrés empiriquement. Le changer déplacerait les trois seuils d'un coup.
 */
const REFERENCE_ZONE_FPS = 40;

// `getPotentialVisibleTiles` n'alloue rien : le frustum vient de
// `tilesRenderer.cameraInfo`, et le test de volume est celui de la
// bibliothèque.


/**
 * Résolution des tuiles pendant l'écran de chargement.
 *
 * ⚠️ LA CAMÉRA DU LOGO EST COLLÉE À L'ORIGINE, donc au milieu du modèle : à la
 *    résolution de l'écran, elle ferait charger les tuiles les plus fines de
 *    l'endroit, invisibles à la révélation. À un pixel, elle ne demande que la
 *    première tuile, dont le cadrage a besoin. Le détail est demandé par la
 *    caméra de la scène, enregistrée au chargement du modèle.
 */
function poserResolutionPendantLeLogo(v, camera, canvas) {
    const deLaScene = camera === v.camera;
    const largeur = deLaScene ? canvas.clientWidth || 1 : 1;
    const hauteur = deLaScene ? canvas.clientHeight || 1 : 1;
    v.tilesRenderer.setResolution(camera, largeur, hauteur);
}

export class TegulaRenderLoop {
    /**
     * @param {object} viewer - instance Tegula3D (propriétaire de l'état)
     */
    constructor(viewer) {
        this.v = viewer;
        // Les points où un module s'accroche à la boucle (`PointsDeBoucle.js`).
        viewer.boucle = new PointsDeBoucle();
        this._inscrirePointsDuProduit();
    }

    /**
     * Inscrit les accroches restées dans le cœur (animateur, navigation
     * lissée, ombres différées, mise à l'échelle des cotes). Les modules
     * inscrivent les leurs à leur installation (fond cartographique, sol) ;
     * l'ordre entre elles est celui de leurs priorités.
     */
    _inscrirePointsDuProduit() {
        const v = this.v;
        const boucle = v.boucle;

        // Animations et navigation lissée : AVANT `controls.update()`, qui
        // relit la caméra. Sur une image sautée, seule la navigation lissée
        // est tenue à jour.
        boucle.inscrire('avantControles', { nom: 'animateur', priorite: 10, fn: (now) => v._animateur?.tick(now) });
        boucle.inscrire('avantControles', { nom: 'navigation-lissee', priorite: 20, imageSautee: true, fn: (now) => v._navLisse?.tick(now) });
        boucle.inscrire('avantControles', {
            nom: 'ombres-differees', priorite: 30,
            fn: (now) => { if (v._navLisse) rendreOmbresDifferees(v, now, v._navLisse.enMouvement(now)); },
        });

        // Mesures : mise à l'échelle des étiquettes, au plus toutes les 66 ms.
        boucle.inscrire('apresRendu', {
            nom: 'echelle-cotes', priorite: 10,
            fn: (now) => {
                v._lastMeasureUpdate ||= 0;
                if (now - v._lastMeasureUpdate > 66) {
                    v._lastMeasureUpdate = now;
                    v.measureManager?.updateScales?.();
                }
            },
        });
    }

    /** Initialise l'état sur le viewer puis démarre la boucle. */
    start() {
        const v = this.v;
        v._autoSSE = new RegulateurSSE(plancherMaillage());
        v._lowPowerMode = false;
        v._superLowPower = false;
        v._superLowTimer = null;
        // Rendu à la demande : première frame toujours dessinée, puis à l'invalidation.
        // Voir la porte de rendu et son battement de sécurité dans loop().
        v._needsRedraw   = true;
        v._lastRenderAt  = 0;
        v._framesDrawn   = 0;
        v._framesSkipped = 0;
        v._lastInteraction = performance.now();
        v._lastMoveDetected = v._lastInteraction;
        v.renderLoopId = null;
        v._wakeupPending = false;
        v._boucleSerie = 0;
        // La veille est refusee tant que ce modele n'a pas ete manipule , voir
        // `_veilleAutorisee`. Ces deux champs sont reecrits a la fin du
        // chargement par `ModelLoader.js`.
        v._modelePretA = 0;
        v._interactionDepuisChargement = false;

        this.loop();
    }

    /** Boucle principale (ex-renderLoop). */
    loop() {
        const v = this.v;

        if (v._isDestroyed || !v.renderer) return;

        // ⏱️ `&chrono=1` : temps passé DANS la boucle, dont on déduira la part
        // inoccupée. Un test de nullité par image quand le drapeau est absent.
        const _chr = v._chrono;
        const _tBoucle = _chr ? performance.now() : 0;

        const now = performance.now();
        const dt = now - (v._lastFrameTime || now);
        v._lastFrameTime = now;

        const onLogo = (v.loader && v.activeScene === v.loader.scene);
        const targetFPS = plafondCadence() || (onLogo ? 30 : PLAFOND_BOUCLE_FPS);
        v._didFrameTilesUpdate = false;

        const frameInterval = 1000 / targetFPS;

        if (!this._accumuler(now, dt, frameInterval)) return;

        this._mesurerFps(targetFPS);
        this._initialiserEtats();

        if (!this._veilleProfonde()) return;

        this._planifierSuivante();

        if (!this._inactivite(now)) return;

        const cam = v.activeCam || v.camera;
        if (!v.activeScene || !cam) return;

        this._pilotage(now);

        const c = { now, dt, onLogo, cam, chr: _chr };

        this._tuilesLogo(c);
        this._tuilesNormal(c);

        if (!this._modeEconomie()) return;

        regulerLeSeuil(v, now, this);

        this._pingsRaffinement(c);
        v.boucle.jouer('avantRendu', now, c);

        // Plans near/far dynamiques.
        if (!onLogo) this._updateClipPlanes(cam);

        // Ciel cuit en ambiance : régénéré ici, AVANT le rendu principal, jamais
        // pendant lui (un rendu de cubemap dans une passe ferait échouer le graphe).
        v.sceneManager?.cielEnv?.tick?.(performance.now());

        this._rendre(c);

        v.boucle.jouer('apresRendu', now, c);

        if (_chr) _chr.ajouter('boucle', performance.now() - _tBoucle);
    }

    /**
     * Accumulateur de cadence : rend `false` quand l'image est sautée.
     * Une image sautée met quand même à jour les contrôles et le logo.
     */
    _accumuler(now, dt, frameInterval) {
        const v = this.v;

        // ⚠️⚠️ L'ACCUMULATEUR ETAIT ECRETE AVANT D'ETRE COMPARE, ET CELA
        // PLAFONNAIT TOUT LE VIEWER A UNE IMAGE SUR DEUX.
        //
        // L'ancienne sequence etait : accumuler, ecreter a `frameInterval`,
        // puis exiger `>= frameInterval` pour dessiner. Sur un ecran a 60 Hz,
        // l'ecart mesure entre deux images vaut 16,6 ms, donc TOUJOURS un
        // cheveu sous les 16,666 ms exigees : l'image etait sautee, et
        // l'ecretage detruisait le reliquat qui aurait permis a la suivante de
        // passer. Une image sur deux, soit 30 im/s au plafond.
        //
        // Les durees mesurees (33,4 / 50,0 / 66,7 / 100,1 ms...) sont des
        // multiples de 16,7 ms : cela denonce des images entieres sautees et
        // non un travail qui deborderait progressivement.
        //
        // ⚠️ LE RELIQUAT SE REPORTE desormais, et la borne anti-spirale est
        // posee APRES l'accumulation, jamais entre elle et la comparaison. La
        // tolerance d'un demi-milliseconde absorbe la gigue d'horloge, sans
        // quoi le meme cheveu suffirait a tout rejouer.
        v._accumulatedTime = (v._accumulatedTime || 0) + dt;
        const PLAFOND_ACC = frameInterval * 4;
        if (v._accumulatedTime > PLAFOND_ACC) v._accumulatedTime = PLAFOND_ACC;

        if (v._accumulatedTime + 0.5 < frameInterval) {
            // Frame skippée : on met quand même à jour les contrôles et le ghost
            v.boucle.jouerSurImageSautee(now);
            if (v.controls?.update) {
                try {
                    const fn = v.controls.update;
                    if (fn.length >= 1) fn.call(v.controls, dt / 1000);
                    else fn.call(v.controls);
                } catch { }
            }
            if (v.loader?.tick) v.loader.tick(now);
            this._planifier();
            return false;
        }

        v._accumulatedTime -= frameInterval;

        return true;
    }

    /**
     * Mesure de la cadence réelle (moyenne exponentielle `_avgFps`).
     */
    _mesurerFps(targetFPS) {
        const v = this.v;
        // Mesure FPS réel
        const nowRender = performance.now();
        const dtRender = nowRender - (v._lastRenderTime || nowRender);
        v._lastRenderTime = nowRender;

        const effectiveFps = dtRender > 0 ? (1000 / dtRender) : targetFPS;
        v._avgFps = v._avgFps ? 0.9 * v._avgFps + 0.1 * effectiveFps : effectiveFps;

        // Interaction avec la porte de rendu à la demande, à connaître avant de
        // toucher à l'un ou à l'autre. _avgFps mesure la cadence de la BOUCLE, pas
        // celle des dessins : sur une frame sautée, l'itération est bon marché, donc
        // _avgFps remonte vers targetFPS sans que le GPU ait été sollicité. Deux
        // gardes s'appuient dessus (_gpuSaturated, et la décimation des nuages).
        //
        // Ce n'est PAS un problème, pour une raison qu'il faut avoir en tête : les
        // sources d'invalidation se déclenchent en rafale exactement quand ces gardes
        // comptent. Pendant que le SSE descend, chaque tuile qui arrive émet
        // 'load-model' ou 'tile-visibility-change', donc _needsRedraw est vrai
        // presque à chaque frame, on dessine, et _avgFps redevient une mesure juste.
        // On ne saute des frames qu'une fois tout stabilisé, c'est-à-dire quand il
        // n'y a plus ni raffinement à freiner ni coût à réduire.
        //
        // Si un jour un garde doit connaître le coût GPU réel indépendamment de la
        // porte, mesurer la DURÉE du bloc de rendu plutôt que sa fréquence — pas
        // rebrancher _lastRenderTime sur les seules frames dessinées, qui ferait
        // lire 2 im/s au repos et déclencherait les gardes à tort.
    }

    /**
     * États posés une seule fois (régulateur de secours, contrôle d'ombre).
     */
    _initialiserEtats() {
        const v = this.v;
        v._autoSSE ||= RegulateurSSE.parDefaut(v);
        v._shadowCtl ||= {
            lastCamPos: new THREE.Vector3(),
            lastCamQuat: new THREE.Quaternion(),
            lastUpdate: 0,
            minInterval: 500,
        };
    }

    /**
     * Super basse consommation : rend `false` quand le rendu est suspendu.
     */
    _veilleProfonde() {
        const v = this.v;
        if (v.isLoading && v._superLowPower) {
            if (v._superLowTimer) { clearInterval(v._superLowTimer); v._superLowTimer = null; }
            v._superLowPower = false;
        }

        if (!v.isLoading && v._superLowPower) {
            if (!v._superLowTimer) {
                console.log(" Super Low Power: rendu suspendu (surveillance active)");
                v._superLowTimer = setInterval(() => {
                    if (performance.now() - (v._lastInteraction || 0) < 300) {
                        clearInterval(v._superLowTimer);
                        v._superLowTimer = null;
                        v._superLowPower = false;
                        console.log(" Réveil (activité DOM)");
                        this._planifier();
                        return;
                    }
                    if ((v._autoSSE?.moveSpeed ?? 0) > 2.0) {
                        clearInterval(v._superLowTimer);
                        v._superLowTimer = null;
                        v._superLowPower = false;
                        console.log(" Réveil (moveSpeed>2)");
                        this._planifier();
                    }
                }, 500);
            }
            return false;
        }

        return true;
    }

    /**
     * Planifie la prochaine image (cadence réduite en mode basse consommation).
     */
    _planifierSuivante() {
        const v = this.v;
        if (v._lowPowerMode && !v.isLoading) {
            this._planifier(1000 / (30 / 2));
        } else {
            this._planifier();
        }
    }

    /**
     * Détection d'inactivité prolongée : rend `false` quand on passe en veille.
     */
    _inactivite(now) {
        const v = this.v;
        const IDLE_TIMEOUT = 15000;
        if (v.isLoading) {
            v._lastInteraction = now;
        } else if (!v._superLowPower && (now - (v._lastInteraction || 0)) > IDLE_TIMEOUT
                   && this._veilleAutorisee(now)) {
            // Bloquer le super-low si le raffinement n'est pas terminé
            const _tr = v.tilesRenderer;
            const _etMin = v._autoSSE?.min ?? 12;
            const _notRefined = _tr && (
                (_tr.errorTarget ?? _etMin) > (_etMin + 0.01) ||
                (_tr.loadProgress ?? 0) < 0.999 ||
                travauxEnCours(_tr) > 0
            );
            if (_notRefined) {
                v._lastInteraction = now; // repousser le timer tant que le raffinement est en cours
            } else {
                console.log(" Passage en Super Low Power (veille)");
                this._enterSuperLow();
                return false;
            }
        }

        return true;
    }

    /**
     * Navigation lissée, ombres différées, contrôles, borne du sol et logo,
     * dans cet ordre : `controls.update()` relit la caméra que la navigation pose.
     */
    _pilotage(now) {
        const v = this.v;
        // Animations, navigation lissée : AVANT `controls.update()`, qui relit la caméra.
        v.boucle.jouer('avantControles', now);
        if (v.controls?.update) v.controls.update();
        appliquerBorneSol(v, now);
        if (v.loader?.tick) v.loader.tick(now);
    }

    /**
     * Chargement des tuiles à pleine vitesse pendant l'animation du logo.
     */
    _tuilesLogo(c) {
        const v = this.v;
        const { onLogo } = c;
        // tilesRenderer.update() est différé via MessageChannel pour s'exécuter
        // APRÈS que le frame courant soit peint. Cela évite que les 20-30ms de
        // traitement CPU (parsing, events tiles) ne retardent le render du logo
        // et ne causent de jank sur l'animation.
        if (v.tilesRenderer && onLogo) {
            v._bgPulseAt ||= 0;
            if (performance.now() >= v._bgPulseAt) {
                const _cam = v.activeCam || v.camera;
                const canvas = v.renderer.domElement;
                _cam.updateMatrixWorld();
                v.tilesRenderer.setCamera(_cam);
                poserResolutionPendantLeLogo(v, _cam, canvas);
                // Nuages de points : pulse à ~60 fps (16 ms) pour saturer les queues
                // rapidement. Mesh LOD : 100 ms suffisent (hiérarchie progressive).
                v._bgPulseAt = performance.now() + (v.ModelType === 'pointCloud' ? 16 : 100);

                if (!v._tileUpdatePending) {
                    v._tileUpdatePending = true;
                    v._tileUpdateMC ||= (() => {
                        const ch = new MessageChannel();
                        ch.port1.onmessage = () => {
                            v._tileUpdatePending = false;
                            if (v.tilesRenderer && !v._isDestroyed) v.tilesRenderer.update();
                        };
                        return ch;
                    })();
                    v._tileUpdateMC.port2.postMessage('');
                }
            }
        }
    }

    /**
     * Tuiles hors logo : files, mise à jour, kick, ombres, verrou du SSE.
     */
    _tuilesNormal(c) {
        const v = this.v;
        const { now, onLogo, cam } = c;

        if (v.tilesRenderer && !onLogo) {
            if (v._didFrameTilesUpdate == null) v._didFrameTilesUpdate = false;

            this._filesAdaptatives(now);
            const msSpeed = this._miseAJourTuiles(cam, now);
            this._kickRaffinement(msSpeed, now);
            this._ombresCadencees(cam, now, msSpeed);
            this._verrouSSE(now);
        }
    }

    /**
     * Régime des files de chargement selon la zone de FPS et le mouvement.
     */
    _filesAdaptatives(now) {
        const v = this.v;

                const fForJobs = v._autoSSE?.sizeFactor ?? 1.0;
                const speedBoost = fForJobs < 1.0 ? Math.min(1.4 / Math.max(fForJobs, 0.5), 2.0) : 1.0;
                // Les nuages de points chargent beaucoup de tiles feuilles indépendantes :
                // parse et processNode bénéficient d'un parallélisme accru (+60 %).
                const isPC = v.ModelType === 'pointCloud';
                const pcBoost = isPC ? 1.6 : 1.0;
                const tiers = {
                    low:  { d: Math.round(16 * speedBoost), p: Math.round(6  * speedBoost * pcBoost), n: Math.round(4  * speedBoost * pcBoost) },
                    mid:  { d: Math.round(24 * speedBoost), p: Math.round(7  * speedBoost * pcBoost), n: Math.round(5  * speedBoost * pcBoost) },
                    high: { d: Math.round(32 * speedBoost), p: Math.round(8  * speedBoost * pcBoost), n: Math.round(6  * speedBoost * pcBoost) },
                };
                // Seuil abaissé (était 12x) : avec un cache LRU mesh élargi (plus de tuiles
                // résidentes possibles), les paliers réactifs basés sur le FPS mesuré (jusqu'à
                // d:48/p:12, réagissant avec 500ms de retard) laissaient passer un pic de
                // parsing/téléchargement pendant une manipulation modérée, avant même qu'un
                // mouvement "rapide" soit détecté. Un mouvement réel bascule maintenant
                // immédiatement sur le régime conservateur {d:10,p:2,n:2} — aucun impact sur
                // la qualité finale ni le plafond du cache, seulement le rythme de chargement
                // pendant la manipulation.
                const movingHardNow = (v._autoSSE?.moveSpeed ?? 0) > 4 * fForJobs;
                if (movingHardNow !== v._movingHard) {
                    v._movingHard = movingHardNow;
                    v._lastQueueUpdate = 0;
                }
                v._lastQueueUpdate ||= 0;
                v._lastFpsZone ||= "high";
                // Caméra à l'arrêt (même seuil que IMMOBILE_SPEED ailleurs dans ce fichier) :
                // aucune manipulation en cours à protéger, on peut débiter le solde de tuiles
                // en attente beaucoup plus vite. Sans ce palier "idle", le plafond de cache LRU
                // élargi (voir ModelLoader.js) met longtemps à se stabiliser après un
                // mouvement, car les plafonds download/parse restent ceux, prudents, du mode
                // interactif (32/8 pour un mesh en zone FPS "high").
                //
                // ⚠️⚠️ LES NUAGES EN ETAIENT EXCLUS PAR UN `!isPC`, ET C'EST LE
                // CHARGEMENT INITIAL QUE CELA PENALISAIT LE PLUS , la camera y est
                // par definition a l'arret, l'utilisateur attend, et il n'y a
                // justement aucune manipulation a proteger. A la revelation, un
                // maillage etait en 64/16/10 quand un nuage plafonnait a 24/11/8,
                // sur des tuiles SEPT FOIS plus lourdes : l'exclusion jouait a
                // l'envers de sa raison d'etre.
                //
                // Aucune raison ecrite ne l'accompagnait. Le seul motif consigne
                // dans ce bloc , « la saturation du proxy Vite en dev » , porte sur
                // le plafond de TELECHARGEMENT plus bas, jamais sur ce palier, et
                // c'est un motif de developpement : la production passe par nginx.
                // ⚠️⚠️ ARRÊT FRANC, LU SUR LA POSE , voir `_arretFilesActif`
                // (shared/ReglagesEssai.js) pour la mesure qui le motive. `moveSpeed` est une
                // moyenne mobile : elle met une à deux secondes à retomber, pendant
                // lesquelles la file de décodage reste à deux places avec une
                // centaine de tuiles déjà téléchargées en attente.
                //
                // ⚠️ Ce bloc-ci s'exécute à CHAQUE image ; seul son cœur est bridé
                // à 500 ms. La détection est donc immédiate, et elle force la mise à
                // jour en remettant `_lastQueueUpdate` à zéro , exactement le
                // mécanisme déjà employé six lignes plus haut pour `_movingHard`.

        const _arretFranc = this._lireArretFranc(now);

                // ⚠️ L'ARRÊT FRANC L'EMPORTE SUR `_movingHard`, et il le doit : ce
                // dernier est calculé sur la même moyenne mobile retardataire, donc
                // le laisser gagner annulerait tout le correctif.
                const isFullyIdle = _arretFranc
                    || (!v._movingHard && (v._autoSSE?.moveSpeed ?? 0) < 3.0 * fForJobs);

        this._poserFiles(now, tiers, isFullyIdle, isPC);
    }

    /**
     * Arrêt franc de la caméra, lu sur la pose et non sur `moveSpeed`.
     */
    _lireArretFranc(now) {
        const v = this.v;
                let _arretFranc = false;
                if (_arretFilesActif()) {
                    const _c = v.camera;
                    if (_c) {
                        const _p = _c.position, _q = _c.quaternion;
                        const _ref = v._filesPose;
                        if (!_ref) {
                            v._filesPose = { x: _p.x, y: _p.y, z: _p.z,
                                             qx: _q.x, qy: _q.y, qz: _q.z, qw: _q.w };
                            v._filesStillSince = 0;
                        } else {
                            // Même seuil relatif que la porte de rendu : un centième
                            // de pixel à l'écran, onze ordres de grandeur au-dessus
                            // de la gigue d'amortissement.
                            const _t = v.controls?.target;
                            const _r = Math.max(1e-6, _t ? _p.distanceTo(_t) : (_p.length() || 1));
                            const _dp = Math.abs(_ref.x - _p.x) + Math.abs(_ref.y - _p.y)
                                      + Math.abs(_ref.z - _p.z);
                            const _dq = Math.abs(_ref.qx - _q.x) + Math.abs(_ref.qy - _q.y)
                                      + Math.abs(_ref.qz - _q.z) + Math.abs(_ref.qw - _q.w);
                            if (_dp > _r * 1e-5 || _dq > 1e-5) {
                                _ref.x = _p.x; _ref.y = _p.y; _ref.z = _p.z;
                                _ref.qx = _q.x; _ref.qy = _q.y; _ref.qz = _q.z; _ref.qw = _q.w;
                                v._filesStillSince = 0;
                            } else if (!v._filesStillSince) {
                                v._filesStillSince = now;
                            }
                        }
                        _arretFranc = !!v._filesStillSince
                            && (now - v._filesStillSince) >= _ARRET_FILES_MS;
                    }
                    // La bascule force la repose des files sans attendre le tick.
                    if (_arretFranc !== !!v._filesArret) {
                        v._filesArret = _arretFranc;
                        v._lastQueueUpdate = 0;
                    }
                }

        return _arretFranc;
    }

    /**
     * Repose les plafonds des files toutes les 500 ms.
     */
    _poserFiles(now, tiers, isFullyIdle, isPC) {
        const v = this.v;
                if (now - v._lastQueueUpdate > 500) {
                    v._lastQueueUpdate = now;
                    // ⚠️⚠️ REFERENCE DE ZONE, ET SURTOUT PAS LE PLAFOND DE BOUCLE.
                    // `targetFPS` faisait double emploi : plafond de la boucle ET
                    // etalon du classement en zones de chargement. Le relever de 40
                    // a 60 aurait donc exige 54 im/s pour atteindre la zone
                    // « high », au lieu de 36 : les files se seraient RESSERREES
                    // alors qu'on cherchait a les ouvrir. Les deux sont desormais
                    // separes, et cet etalon reste a 40 , la valeur contre laquelle
                    // les paliers ont ete calibres.
                    const tFPS = REFERENCE_ZONE_FPS;
                    const avg = v._avgFps ?? tFPS;
                    const zone = avg < tFPS * 0.6 ? "low" : (avg < tFPS * 0.9 ? "mid" : "high");
                    let cfg = tiers[zone];
                    let zoneKey = zone;
                    // ⚠️⚠️ `isFullyIdle` PASSE DEVANT `_movingHard`, et c'est le
                    // cœur du correctif : `_movingHard` se lit sur `moveSpeed`, la
                    // moyenne mobile qui met une à deux secondes à retomber. Le
                    // laisser gagner maintiendrait le régime à deux places de
                    // décodage pendant toute cette latence , exactement ce qu'on
                    // vient de mesurer à 107 tuiles en attente.
                    if (isFullyIdle) {
                        cfg = filesAuRepos(v);
                        zoneKey = "idle";
                        v._movingDprFactor = 1.0;
                    } else if (v._movingHard) {
                        // ⚠️ QUATRE PLACES DE DÉCODAGE EN MOUVEMENT, ET NON DEUX.
                        // File saturée au ras d'un mur (jusqu'à 208 tuiles en
                        // attente) : 4 places décodent beaucoup plus de tuiles
                        // pendant le geste qu'à 2, pour la même image médiane ; à
                        // 8 la fluidité se dégrade. Les normales directes ont
                        // ramené le coût d'un décodage à 0,6 ms de fil principal.
                        // docs/audits/AUDIT_RAFFINEMENT_CHARGEMENT.md, § 9.
                        // `?decodage_mouv=<n>` règle la valeur, `=2` rend l'ancienne.
                        if (v._decodageMouv === undefined) {
                            v._decodageMouv = 4;
                            try {
                                const _d = Number(new URLSearchParams(location.search).get('decodage_mouv'));
                                if (Number.isFinite(_d) && _d > 0) v._decodageMouv = _d;
                            } catch { /* hors navigateur */ }
                        }
                        cfg = { d: 10, p: v._decodageMouv, n: Math.max(2, Math.ceil(v._decodageMouv / 2)) };
                        zoneKey = "moving";
                        v._movingDprFactor = 0.85;
                    } else {
                        v._movingDprFactor = 1.0;
                    }
                    if (zoneKey !== v._lastFpsZone) {
                        v._lastFpsZone = zoneKey;
                        // Nuages de points : plafonné à 24 (vs 48 pour mesh) pour éviter
                        // la saturation du proxy Vite en dev avec 58k+ tuiles simultanées.
                        const dCeil = zoneKey === 'idle' ? 64 : (isPC ? 24 : 48);
                        const pCeil = zoneKey === 'idle' ? 16 : (isPC ? 20 : 12);
                        const nCeil = zoneKey === 'idle' ? 10 : (isPC ? 16 : 8);
                        poserMaxJobs(v.tilesRenderer.downloadQueue,    Math.min(dCeil, cfg.d));
                        poserMaxJobs(v.tilesRenderer.parseQueue,       Math.min(pCeil, cfg.p));
                        poserMaxJobs(v.tilesRenderer.processNodeQueue, Math.min(nCeil, cfg.n));
                    }
                }
    }

    /**
     * Caméra et résolution des tuiles, puis parcours de l'arbre bridé.
     * Rend la vitesse de caméra lue, que les étapes suivantes réutilisent.
     */
    _miseAJourTuiles(cam, now) {
        const v = this.v;
                cam.updateMatrixWorld();
                v.tilesRenderer.setCamera(cam);
                const canvas = v.renderer.domElement;
                const w = canvas.clientWidth || 1;
                const h = canvas.clientHeight || 1;
                const sseDPR = Math.min(Math.min(window.devicePixelRatio || 1, 1.0), v._movingDprFactor ?? 1.0);
                v._lastSseRes ||= { w: 0, h: 0, dpr: 0 };
                if (v._lastSseRes.w !== w || v._lastSseRes.h !== h || Math.abs(v._lastSseRes.dpr - sseDPR) > 1e-3) {
                    v.tilesRenderer.setResolution(cam, (w * sseDPR) | 0, (h * sseDPR) | 0);
                    v._lastSseRes = { w, h, dpr: sseDPR };
                }
                const msSpeed = v._autoSSE?.moveSpeed ?? 0;
                const jobsActive = travauxEnCours(v.tilesRenderer);

                // Fix 1 — Queue drain : si la file vient de se vider, forcer le prochain
                // ajustement SSE immédiatement (sans attendre les 250 ms du polling).
                // Sur bonne connexion les tuiles chargent en <100 ms : sans ça on gaspille
                // 150 ms de bande passante disponible entre deux paliers de raffinement.
                if (v._autoSSE) {
                    const _prevJ = v._autoSSE._prevJobsActive ?? 0;
                    if (jobsActive === 0 && _prevJ > 0) v._autoSSE.lastAdjust = 0;
                    v._autoSSE._prevJobsActive = jobsActive;
                }
                v._lastDeferPulse ||= 0;
                const pulseDue = (now - v._lastDeferPulse) > 250;
                // ⚠️⚠️ NE PAS REPARCOURIR L'ARBRE A CHAQUE FRAME EN DEPLACEMENT.
                //
                // `msSpeed > 2` signifie « la camera bouge ». La condition
                // d'origine declenchait donc `tilesRenderer.update()` a CHAQUE
                // frame : le parcours complet de l'arbre de tuiles , 2 452 noeuds
                // sur « Blasimon » , avec pour chacun son erreur a l'ecran et son
                // test de frustum, en JavaScript sur le fil principal.
                //
                // C'est le poste dominant, et il explique le symptome exact : fluide
                // a l'arret, saccade au deplacement. Ce n'est pas le rendu qui
                // change, c'est ce parcours qui passe de 4 fois par seconde a
                // quarante. La carte graphique travaille
                // 1 a 2 ms sur les 25 d'une frame, le rendu 4 ms , les ~20 ms
                // restantes sont ce parcours et le decodage des tuiles.
                //
                // La selection de niveau ne change pas en 25 ms : un parcours tous
                // les 60 ms est indiscernable a l'oeil et divise le cout par deux ou
                // trois.
                //
                // ⚠️ `&parcours=<ms>` permet de le mesurer, et `&parcours=0` rend
                // EXACTEMENT l'ancien comportement , une optimisation qu'on ne peut
                // pas eteindre n'est plus mesurable.
                const enMouvement  = msSpeed > 2;
                // ⚠️⚠️ AUCUN BRIDAGE AVANT QUE LE VOILE SOIT LEVE.
                //
                // `tiles-load-end` est emis A L'INTERIEUR de `update()`, quand les
                // files se trouvent vides. Brider `update()` ouvre donc une fenetre
                // pendant le chargement initial :
                //
                //   1. le SSE fait descendre `errorTarget` a son plancher ;
                //   2. les tuiles fines ne sont pas encore DEMANDEES , seule la
                //      traversee de l'arbre les decouvre, et elle n'a pas tourne ;
                //   3. `update()` s'execute, trouve les files vides, emet
                //      `tiles-load-end` ;
                //   4. `readyToShow` est satisfaite , plancher atteint ET evenement
                //      recu , et le voile se leve sur un modele non raffine.
                //
                // C'est ce qui ferait afficher le modele avant la fin du
                // raffinement.
                //
                // Le bridage ne servait de toute facon a RIEN pendant cette phase :
                // la camera ne bouge pas, l'utilisateur attend. Il ne prend effet
                // qu'apres la revelation, quand la navigation commence , c'est-a-dire
                // exactement le cas qu'il visait.
                const brider = v._logoHidden === true;

                // ⚠️⚠️ LE BRIDAGE COUVRE AUSSI LE CHARGEMENT, ET C'EST LE POINT.
                //
                // `jobsActive > 0` était un terme OU **indépendant** : le bridage ne
                // s'appliquait qu'au mouvement, et des tuiles en vol suffisaient à
                // reparcourir l'arbre à CHAQUE IMAGE, quelle que soit la valeur de
                // `intervalleParcours`.
                //
                // Or c'est la situation permanente d'un maillage texturé massif en
                // navigation : un viewer en flux a toujours des tuiles en vol. Le
                // bridage ne mordrait donc **jamais** sur les gros modèles ,
                // exactement ceux qu'il vise.
                //
                // Coût de ce parcours, mesuré dans la bibliothèque : `update()`
                // enchaîne QUATRE passes récursives complètes , `markUsedTiles`,
                // `markUsedSetLeaves`, `markVisibleTiles`, `toggleTiles` , soit
                // ~9 800 visites de nœud par appel sur « Blasimon » (2 452 nœuds
                // utilisés), chacune avec son erreur à l'écran et son test de tronc
                // de vue, en JavaScript sur le fil principal.
                //
                // ⚠️ AVANT LA LEVÉE DU VOILE, RIEN NE CHANGE : `!brider` rend
                // `parcoursDu` vrai sans condition. C'est la garde exigée par le
                // commentaire ci-dessus, et elle reste entière , sans elle, le voile
                // se lèverait de nouveau sur un modèle non raffiné.
                //
                // ⚠️ `pulseDue` (250 ms) demeure un PLANCHER inconditionnel : quoi
                // qu'il arrive, l'arbre est parcouru quatre fois par seconde, donc
                // `tiles-load-end` ne peut pas être différé indéfiniment.
                //
                // ⚠️ RETOUR ARRIÈRE : `&parcours=0` rétablit exactement l'ancien
                // comportement, bridage nul, pour les deux termes à la fois.
                const parcoursDu = !brider || (now - v._lastDeferPulse) > intervalleParcours(v);
                // Élagage par occlusion : la carte de profondeur est capturée ici et
                // relue de façon asynchrone. ⚠️ Une carte neuve déclenche aussitôt son
                // parcours : attendre le prochain battement la laisserait vieillir
                // pendant que la caméra avance.
                v._occlusion?.tick?.(now);
                const carteNeuve = v._occlusion?.carteNeuve?.() ?? false;
                const needUpdate =
                    (!v._deferTilesUpdate && (((enMouvement || jobsActive > 0) && parcoursDu) || pulseDue)) ||
                    (v._deferTilesUpdate && pulseDue) || carteNeuve;
                if (needUpdate) {
                    v._lastDeferPulse = now;
                    v.tilesRenderer.update();
                    v._didFrameTilesUpdate = true;
                }

        return msSpeed;
    }

    /**
     * Kick de raffinement quand tout est calme.
     */
    _kickRaffinement(msSpeed, now) {
        const v = this.v;
                const progress = v.tilesRenderer.loadProgress ?? 0;
                const jobs = travauxEnCours(v.tilesRenderer);
                const still = msSpeed < 0.01;
                const loaded = progress > 0.85;
                const idle = jobs < 5;
                v._refineKick ||= { active: false, since: 0 };
                if (!v._refineKick.active && still && loaded && idle) {
                    if (!v._didFrameTilesUpdate) { v.tilesRenderer.update(); v._didFrameTilesUpdate = true; }
                    v._refineKick.active = true;
                    v._refineKick.since = now;
                }
                if (v._refineKick.active && (!still || now - v._refineKick.since > 2000)) {
                    v._refineKick.active = false;
                }
    }

    /**
     * Carte d'ombre : cadencée en mouvement, gelée quand la scène est stable.
     */
    _ombresCadencees(cam, now, msSpeed) {
        const v = this.v;
                const camMoved =
                    cam.position.distanceToSquared(v._shadowCtl.lastCamPos) > 1e-4 ||
                    cam.quaternion.angleTo(v._shadowCtl.lastCamQuat) > 1e-3;
                // ⚠️ LA LUMIÈRE COMPTE AUTANT QUE LA CAMÉRA.
                //
                // Ce test ne regardait que la caméra : déplacer le SOLEIL sans
                // toucher à la vue laissait la carte gelée, et Three.js sort
                // alors de `WebGLShadowMap.render` avant même d'appeler
                // `shadow.updateMatrices` — carte ET matrice restent donc
                // périmées ensemble. L'ombre demeurait collée à la position
                // précédente du soleil, ce qui se lit comme une disparition
                // quand celui-ci a beaucoup tourné.
                //
                // Le drapeau passe par `moving` plutôt que de forcer
                // `needsUpdate` : le rafraîchissement garde ainsi la cadence
                // que la boucle s'impose déjà (250 ms), au lieu d'une rafale
                // d'un rendu d'ombre par image pendant un glissé.
                const moving = camMoved || msSpeed > 5 || v._shadowCtl.lightMoved === true;

                if (moving) v._shadowCtl.frozen = false;  // dégel dès que la caméra ou la lumière bouge
                v._shadowCtl.lightMoved = false;

                // ⚠️ `&nav=nira` : EN MOUVEMENT la carte d'ombre se rafraîchit moins
                // souvent. Mesuré sur « Blasimon » de près (1 100 objets, tous
                // projetant) : ombres éteintes, les tâches longues passent de 26-37
                // (jusqu'à 120 ms) à 1-3 (51 ms) ; la passe d'ombre re-soumet tous
                // les objets. La carte est dessinée une dernière fois à l'arrêt.
                v._shadowCtl.moving = moving;
                const intervalMouv = v._navLisse ? navOmbreMouvement : (v._shadowCtl.minInterval || 250);
                const interval = moving ? intervalMouv : 800;
                const timeOk = (now - v._shadowCtl.lastUpdate) > interval;
                v.renderer.shadowMap.autoUpdate = false;

                if (!v._shadowCtl.frozen && timeOk) {
                    // Le tronc d'ombre suit la région regardée : il était recalculé
                    // aux seuls `tiles-load-end`, donc périmé dès qu'on bougeait sans
                    // charger de tuile , et l'ombre sortait du tronc et disparaissait.
                    // Au rythme de la carte d'ombre, et jamais sans ombres actives.
                    if (v.lights?._shadowsEnabled !== false) {
                        try { v.lights?._tightenShadowFrustum?.(); } catch (_) { /* la carte reste sur son tronc */ }
                    }
                    v.renderer.shadowMap.needsUpdate = true;
                    statsOmbre(v).rendusCadence++;
                    v._shadowCtl.lastUpdate = now;
                    if (!moving) v._shadowCtl.frozen = true; // une mise à jour à l'arrêt puis gel
                }

        this._traduireOmbresWebGPU();

                v._shadowCtl.lastCamPos.copy(cam.position);
                v._shadowCtl.lastCamQuat.copy(cam.quaternion);
    }

    /**
     * Reporte les drapeaux de `shadowMap` sur les lumières (moteur unifié).
     */
    _traduireOmbresWebGPU() {
        const v = this.v;
                // ⚠️⚠️ SOUS LE MOTEUR UNIFIÉ, TOUT CE QUI PRÉCÈDE N'EXISTE PAS. Son
                // `renderer.shadowMap` est un littéral `{ enabled, transmitted, type }`
                // , `three.webgpu.js:58449` , et les chaînes `shadowMap.autoUpdate` et
                // `shadowMap.needsUpdate` y comptent ZÉRO occurrence, contre deux
                // chacune dans `three.module.js`. Nos seize écritures posaient donc des
                // propriétés que personne ne lit.
                //
                // Ce que `ShadowNode.updateBefore` lit, ce sont les drapeaux de
                // `LightShadow` : `shadow.needsUpdate || shadow.autoUpdate`, et
                // `autoUpdate` vaut `true` par défaut. La carte se rafraîchissait donc
                // à volonté. MESURÉ sur « peugeot » : 32,7 rendus d'ombre par seconde
                // en mouvement là où la politique en veut 4, et 14,2 À L'ARRÊT là où le
                // gel en veut zéro.
                //
                // ⚠️ UN SEUL POINT DE TRADUCTION, délibérément : on RELIT ce que le bloc
                // ci-dessus vient d'écrire et on le reporte sur les lumières. Les quinze
                // autres écritures du projet , `LightDrag`, `LightsManager`,
                // `ModelLoader` , continuent d'écrire au même endroit et deviennent
                // opérantes sans qu'on les touche. Les router une par une aurait été la
                // liste parallèle que ce projet paie régulièrement.
                //
                // ⚠️ ET C'EST UN SECOND FILET CONTRE LA COURSE : `autoUpdate` à faux
                // fait sortir `updateBefore` AVANT `updateShadow`, donc avant le
                // déréférencement de `shadowMap` qui gelait l'interface.
                if (v.renderer.isWebGPURenderer === true) {
                    const sm = v.renderer.shadowMap;
                    // ⚠️⚠️ LES ENFANTS DIRECTS, JAMAIS `traverse`.
                    //
                    // Ce bloc est un FRERE du bloc cadence ci-dessus, pas son
                    // enfant : il s'execute a CHAQUE image. Un `scene.traverse`
                    // y parcourait donc tout le graphe, TUILES COMPRISES ,
                    // plusieurs milliers de noeuds par image sur une cathedrale,
                    // pour n'y trouver que deux ou trois lumieres. Et le cout a
                    // double le jour ou la boucle est repassee de 30 a 60 im/s.
                    //
                    // ⚠️ INVARIANT : toutes les lumieres sont des enfants DIRECTS
                    // de la scene , `scene.add(hemiLight)` et `scene.add(dirLight)`
                    // dans LightsManager.js, `v.scene.add(sweepLight)` dans
                    // LightDrag.js. Une lumiere qu'on rangerait dans un groupe
                    // cesserait d'etre vue ici, et la course sur `shadowMap` qui
                    // gelait l'interface reviendrait pour elle seule.
                    const enfants = v.scene?.children;
                    if (enfants) {
                        for (let i = 0; i < enfants.length; i++) {
                            const o = enfants[i];
                            if (!o.isLight || !o.shadow) continue;
                            o.shadow.autoUpdate = sm.autoUpdate === true;
                            if (sm.needsUpdate === true) o.shadow.needsUpdate = true;
                        }
                    }
                    // Consommée : sans cela le drapeau resterait vrai et la carte se
                    // rafraîchirait de nouveau à chaque image.
                    if (sm.needsUpdate === true) sm.needsUpdate = false;
                }
    }

    /**
     * Verrou du SSE tant que le raffinement n'est pas terminé.
     */
    _verrouSSE(now) {
        const v = this.v;
                const jobs = resteDuTravail(v.tilesRenderer);
                const progress = v.tilesRenderer.loadProgress ?? 0;
                const refining = jobs > 0 || progress < 0.999;
                if (refining) {
                    v._autoSSE._lockUntilFullRefine = true;
                } else if (v._autoSSE._lockUntilFullRefine) {
                    v._autoSSE._lockUntilFullRefine = false;
                    v._autoSSE._lastFullRefine = now;
                }
    }

    /**
     * Passage automatique en basse consommation ou en veille selon la vitesse.
     * Rend `false` quand la boucle doit s'arrêter pour cette image.
     */
    _modeEconomie() {
        const v = this.v;
        if (v._autoSSE && typeof v._autoSSE.moveSpeed === "number") {
            const move = v._autoSSE.moveSpeed;
            const MOVE_THRESHOLD = 3.0;
            const IDLE_DELAY = 4000;
            const SUPER_IDLE_DELAY = 10000;
            const _now = performance.now();

            if (move > MOVE_THRESHOLD) {
                v._lastMoveDetected = _now;
                v._lastInteraction = _now;
                if (v._superLowPower) {
                    this._exitSuperLowAndWake("camMove");
                    console.log("🚀 Reprise du rendu (mouvement)");
                }
                if (v._lowPowerMode) this.setLowPowerMode(false);
            }

            const blockEco = v._crossfade || v.isLoading;
            if (blockEco) v._noIdleUntil = Math.max(v._noIdleUntil || 0, _now + 3000);

            const timeSinceMove = _now - (v._lastMoveDetected || 0);
            const idleReady = move < MOVE_THRESHOLD && timeSinceMove >= IDLE_DELAY
                && this._veilleAutorisee(_now);

            if (!v._lowPowerMode && !blockEco) {
                if (idleReady && !v.isLoading) {
                    if (!v._lowPowerTimerId) {
                        v._lowPowerTimerId = setTimeout(() => {
                            v._lowPowerTimerId = null;
                            const t = performance.now();
                            const stillIdle =
                                (t - (v._lastMoveDetected || 0)) >= IDLE_DELAY &&
                                (v._autoSSE?.moveSpeed ?? 0) < MOVE_THRESHOLD &&
                                this._veilleAutorisee(t);
                            if (stillIdle && !v._crossfade) this.setLowPowerMode(true);
                        }, 120);
                    }
                } else if (v._lowPowerTimerId) {
                    clearTimeout(v._lowPowerTimerId);
                    v._lowPowerTimerId = null;
                }
            }

            // ⚠️⚠️ IL Y A DEUX ENTREES EN VEILLE, ET GARDER LA PREMIERE NE SUFFIT
            // PAS. Celle-ci se declenche sur `timeSinceMove`, dix secondes, et
            // celle de `IDLE_TIMEOUT` sur `_lastInteraction`, quinze. Le premier
            // correctif ne couvrait que la seconde : mesure, le modele dormait
            // toujours au bout de vingt-cinq secondes sans le moindre geste.
            if (!blockEco && !v.isLoading && !v._superLowPower
                && timeSinceMove > SUPER_IDLE_DELAY && this._veilleAutorisee(_now)) {
                const tiles = v.tilesRenderer;
                const etMin = v._autoSSE?.min ?? 12;
                const currentET = tiles?.errorTarget ?? etMin;
                const etAtMin = currentET <= (etMin + 0.01);
                const progress = tiles?.loadProgress ?? 0;
                const fullyLoaded = progress >= 0.999;
                const jobsActive =
                    resteDuTravail(tiles);
                if (!etAtMin || !fullyLoaded || jobsActive > 0) {
                    v._lastMoveDetected = _now;
                    return false;
                }
                this._enterSuperLow();
                console.log("🛑 Super Low Power: rendu suspendu (aucune frame, modèle affiné et chargé)");
            }
        }

        return true;
    }

    /**
     * Pings de raffinement périodiques (anti-stall).
     */
    _pingsRaffinement(c) {
        const v = this.v;
        const { now, onLogo } = c;
        if (v.tilesRenderer && !onLogo && !v._didFrameTilesUpdate) {
            v._lastForcedRefine ||= 0;
            const lp = v.tilesRenderer.loadProgress ?? 0;
            if (lp < 0.999 && (now - v._lastForcedRefine) > 1200) {
                v._lastForcedRefine = now;
                v.tilesRenderer.update();
                v._didFrameTilesUpdate = true;
            }
        }
    }

    /**
     * Porte de rendu à la demande : rend `true` si l'image doit être dessinée.
     */
    _doitDessiner(c) {
        const v = this.v;
        const { now, onLogo, cam } = c;

        // Ne redessiner que si l'image a changé. Tout ce qui précède (contrôles,
        // mise à jour des tuiles, régulation du SSE) continue de tourner : le
        // chargement ne doit jamais dépendre du fait qu'on dessine ou pas.
        //
        // Pourquoi une porte et pas une réécriture en boucle inversée à la giro3D
        // (état par défaut = en pause, réveillé par scheduleUpdate) : notre boucle
        // porte bien plus que la leur (SSE en boucle fermée sur l'occupation des
        // files, ratio frustum, bridage des ombres) et elle a été calibrée
        // empiriquement correctif par correctif. La réécrire pour ce gain serait un
        // mauvais rapport risque/bénéfice. La porte obtient l'essentiel du gain sans
        // toucher à la mécanique.
        //
        // BATTEMENT DE SÉCURITÉ, la pièce importante : on redessine de toute façon
        // au moins toutes les 500 ms. Énumérer exhaustivement ce qui change l'image
        // est impossible à garantir dans la durée — un réglage ajouté demain qui
        // oublierait requestRender() figerait l'écran. Avec le battement, une source
        // oubliée se voit au pire 500 ms en retard au lieu de jamais. C'est ce qui
        // rend ce chantier sûr.
        //
        // Le canvas conserve la dernière image composée quand on ne dessine pas
        // (comportement standard, giro3D et Three.js reposent dessus). Le renderer
        // est en `preserveDrawingBuffer: false` : si une recomposition survenait sans
        // frame, le battement rattrape en moins d'une demi-seconde.
        // ⚠️⚠️ ACTIVE PAR DÉFAUT. Elle rapporte, sur un nuage massif en mode
        // Splat : au repos, 168 % de processeur → 33 %, pour une image
        // rigoureusement identique. En navigation elle ne change rien : la
        // caméra bouge, chaque image est neuve.
        //
        // `tests/e2e/e2e_porte_rendu.mjs` éprouve les deux symptômes qu'elle
        // ne doit pas produire : durée de chargement allongée et image périmée.
        //
        //   ?porte=0   -> rétablit exactement le comportement d'avant
        const HEARTBEAT_MS = 500;
        const _gateOn = _porteActive();

        // ⚠️⚠️ LA POSE DE LA CAMÉRA EST COMPARÉE, PAS SEULEMENT ÉCOUTÉE.
        //
        // L'invalidation reposait sur l'événement `change` du contrôleur. Or
        // **`ArcballControls.update()` n'en émet AUCUN** sur un déplacement
        // PROGRAMMÉ , mesuré, 0 événement sur 40 images, là où `MapControls`
        // en émet un par image. Et c'est le contrôleur des modèles « objet »,
        // c'est-à-dire de tout le mode `none`.
        //
        // Le vol vers un point d'intérêt, le recentrage et le mouvement
        // d'ouverture des fenêtres intégrées écrivent tous `camera.position`
        // puis appellent `controls.update()` : sur ces modèles-là, rien
        // n'invalidait, et l'animation retombait sur le seul battement.
        //
        // Sur un modèle « objet », une animation de 40 images écrites à la
        // main ne dessinait que 3 images avec la seule écoute de `change`.
        //
        // ⚠️ ON COMPARE LA POSE PLUTÔT QUE D'ALLONGER LA LISTE DES ÉMETTEURS.
        // Énumérer tout ce qui peut bouger la caméra n'est pas garantissable
        // dans la durée , c'est le raisonnement qui a déjà imposé le battement
        // de sécurité , et un chemin oublié fige l'écran sans rien signaler.
        // Ici la question est posée à la caméra elle-même, donc aucun chemin
        // ne peut y échapper. Coût : sept comparaisons de flottants par image,
        // et seulement tant que rien d'autre n'a déjà invalidé.
        //
        // ⚠️ NI `near` NI `far` : `_updateClipPlanes` les recalcule à chaque
        // image, et les y inclure invaliderait en permanence , la porte ne
        // fermerait plus jamais. Un changement de plans sans mouvement de
        // caméra ne déplace d'ailleurs presque rien à l'écran, et le battement
        // le rattrape en moins d'une demi-seconde.
        // ⚠️⚠️ ET LA COMPARAISON A UN SEUIL, PARCE QU'UNE CAMÉRA « IMMOBILE »
        // NE L'EST JAMAIS AU BIT PRÈS.
        //
        // Une égalité stricte annulerait tout le bénéfice de la porte : au
        // repos la pose change à CHAQUE image, de ~1e-13 m sur la position et
        // ~3e-16 sur le quaternion. C'est le reliquat d'amortissement
        // d'`OrbitControls`, qui recompose `target + offset` par trigonométrie
        // sans rendre les mêmes bits.
        //
        // ⚠️ LE SEUIL SE MESURE EN PIXELS À L'ÉCRAN, jamais en mètres : un
        // millimètre est énorme sur un biface de 32 cm et invisible sur une
        // église de 200 m. Une translation de `d` à la distance `r` déplace
        // l'image de `d/r × H / (2·tan(fov/2))` pixels, soit environ `d/r ×
        // 1270` px pour nos 35° sur 800 px ; une rotation de `θ` la déplace
        // d'autant. À 1e-5, on ignore donc ce qui bouge de moins d'un
        // CENTIÈME de pixel.
        //
        // La séparation est franche, et c'est ce qui rend le seuil sûr : la
        // gigue mesurée est à 4e-16 en relatif, **onze ordres de grandeur** en
        // dessous ; le mouvement d'ouverture d'une fenêtre intégrée, le plus
        // lent du produit, est à 1e-3 rad par image, cent fois au-dessus.
        if (_gateOn && v._needsRedraw === false && cam) {
            const _p = cam.position, _q = cam.quaternion, _pr = v._poseRendue;
            if (!_pr) {
                v._needsRedraw = true;
            } else {
                // Rayon d'orbite : l'échelle à laquelle la scène est regardée.
                const _t = v.controls?.target;
                const _r = Math.max(1e-6, _t ? _p.distanceTo(_t) : (_p.length() || 1));
                const _dp = Math.abs(_pr.x - _p.x) + Math.abs(_pr.y - _p.y) + Math.abs(_pr.z - _p.z);
                const _dq = Math.abs(_pr.qx - _q.x) + Math.abs(_pr.qy - _q.y)
                          + Math.abs(_pr.qz - _q.z) + Math.abs(_pr.qw - _q.w);
                if (_dp > _r * 1e-5 || _dq > 1e-5) v._needsRedraw = true;
            }
        }

        const _mustDraw =
            !_gateOn                                 // porte désactivée
            || onLogo                                // animation du logo : chaque frame
            || v.isLoading || v._crossfade           // transitions en cours
            || v._needsRedraw !== false              // invalidé (défaut : vrai)
            || (now - (v._lastRenderAt || 0)) > HEARTBEAT_MS;

        return _mustDraw;
    }

    /**
     * Médiane et p90 du coût de rendu (`&frametime=1`), toutes les deux secondes.
     */
    _rapporterTempsImage(now, _mesureFrame, _tFrame0) {
        const v = this.v;
        if (_mesureFrame) {
            (v._frameTemps ??= []).push(performance.now() - _tFrame0);
            if (now - (v._frameTempsDernier ?? 0) > 2000) {
                v._frameTempsDernier = now;
                const e = v._frameTemps.slice().sort((a, b) => a - b);
                const med = e[Math.floor(e.length / 2)] ?? 0;
                const p90 = e[Math.floor(e.length * 0.9)] ?? 0;
                // ⚠️ `info.render.calls` S'ACCUMULE SOUS WEBGPU et se remet a
                // zero a chaque frame sous WebGL : le meme champ ne compte
                // pas la meme chose selon le moteur, et le lire brut donnait
                // 2, 34, 62... 2500, croissant sans fin. On rend donc les
                // DEUX lectures , la brute et l'ecart depuis le dernier
                // releve rapporte au nombre de frames , et c'est celle qui
                // reste stable qui dit le nombre d'appels par frame.
                const inf = v.renderer.info?.render;
                const brut = inf?.calls ?? 0;
                const parFrame = e.length ? (brut - (v._drawPrec ?? 0)) / e.length : 0;
                v._drawPrec = brut;

                // ⚡ TEMPS GPU REEL, le seul chiffre qui manquait. Tout ce qui
                // precede est du temps PROCESSEUR de soumission, qui ne dit rien
                // du travail fait par la carte. Disponible sur les DEUX backends
                // du moteur unifie, jamais sur l'ancien `WebGLRenderer`.
                if (v.renderer.resolveTimestampsAsync) {
                    v.renderer.resolveTimestampsAsync('render')
                        .then(() => {
                            const ms = v.renderer.info?.render?.timestamp ?? 0;
                            if (ms > 0) console.log('        gpu |', ms.toFixed(3), 'ms');
                        })
                        .catch(() => {});
                }

                console.log(
                    'frame | mediane', med.toFixed(2).padStart(6), 'ms',
                    '| p90', p90.toFixed(2).padStart(6), 'ms',
                    '| n', String(e.length).padStart(3),
                    '| draw brut', String(brut).padStart(5),
                    '| draw/frame', parFrame.toFixed(1).padStart(6),
                    '| tri', String(inf?.triangles ?? '?').padStart(9),
                );
                v._frameTemps.length = 0;
            }
        }
    }

    /**
     * Dessine l'image : pose de référence, passes, boussole et mesures.
     */
    _dessinerImage(c) {
        const v = this.v;
        const { now, onLogo, cam, chr: _chr } = c;

        v._needsRedraw  = false;
        v._lastRenderAt = now;
        v._framesDrawn  = (v._framesDrawn || 0) + 1;
        // La pose de RÉFÉRENCE est celle de l'image qu'on s'apprête à
        // dessiner. Objet réutilisé : une allocation par image dessinée
        // n'aurait aucune raison d'être.
        if (cam) {
            const _pr = v._poseRendue || (v._poseRendue = {});
            _pr.x  = cam.position.x;   _pr.y  = cam.position.y;   _pr.z  = cam.position.z;
            _pr.qx = cam.quaternion.x; _pr.qy = cam.quaternion.y;
            _pr.qz = cam.quaternion.z; _pr.qw = cam.quaternion.w;
        }
        _chr?.imageDessinee();
        const _tRendu = _chr ? performance.now() : 0;


        // ⚡ MESURE DU COUT PAR FRAME , `&frametime=1`.
        //
        // ⚠️ Le banc d'essai de `ModelLoader.js` ne mesure QU'UNE frame,
        // juste apres `modelReady` , tres probablement la pire sous WebGPU,
        // celle ou les pipelines des tuiles visibles se construisent, et elle
        // est bien plus chere en WebGPU qu'en WebGL : ce facteur ne peut pas
        // etre pris pour acquis sur cette base.
        //
        // Ici on mesure le bloc de rendu COMPLET (override, EDL, SSAO,
        // compas), sur toutes les frames, et l'on rend la MEDIANE , une
        // moyenne serait dominee par les frames de compilation de pipeline,
        // qui sont justement ce qu'on veut distinguer du regime etabli.
        reconcilierVisibilite(v);
        // Faisceau de l'outil « lumière » : suit la lumière même quand elle
        // bouge par un curseur du panneau ou par le soleil réel.
        v._lightDrag?.majFaisceau?.();
        // Premières apparitions étalées : voir `installerEtalementBascules`.
        v._vidangerBascules?.();
        // La carte d'ombre suit la scène affichée : voir `ombreSuitLesBascules`.
        ombreSuitLesBascules(v, now);

        const _mesureFrame = v._mesureFrameTemps === true;
        const _tFrame0 = _mesureFrame ? performance.now() : 0;

        // ⚠️⚠️ PLUS AUCUN `overrideMaterial` ICI.
        //
        // Les modes « Normales » et « Relief » posaient
        // `v.activeScene.overrideMaterial`, qui est GLOBAL PAR CONSTRUCTION :
        // il repeignait le ciel, le fond cartographique, les POI, les cotes
        // de mesure, les repères de calage, le gizmo, le marqueur de pivot
        // et les helpers de lumière. Ils posent désormais leur matériau sur
        // la TUILE, dans `MaterialManager::updateTileMaterial`, exactement
        // comme l'ombrage directionnel : seul le modèle est touché, et sans
        // aucune liste de ce qu'il faudrait épargner.
        //
        // ⚠️ Un état qu'on ne pose plus n'a plus besoin d'être remis à zéro :
        // l'override ne survit plus à la sortie du mode et ne repeint plus la
        // boussole.
        //
        // La branche EDL, elle, continue de neutraliser le champ pour ses
        // passes : elle ne coûte rien et protège d'un override venu d'ailleurs.

        const coucheRendue = rendreCouche(this.v, c.cam, c.onLogo);

        // Sonde `?diag=mesure` : dire si la BOUCLE vit encore. Une image
        // figee sans exception a deux causes opposees , la boucle s'est
        // arretee, ou elle tourne et c'est le moteur qui ne presente plus.
        // Ce battement les separe, et rien d'autre ne le fera.
        if (_DIAG_MESURE) {
            v._diagImages = (v._diagImages || 0) + 1;
            const tDiag = performance.now();
            if (tDiag - (v._diagDerniere || 0) > 1000) {
                console.log('[diag mesure] boucle vivante , %d images en %d ms',
                    v._diagImages, Math.round(tDiag - (v._diagDerniere || tDiag)));
                v._diagImages = 0; v._diagDerniere = tDiag;
            }
        }

        // 🧭 Compas 3D en surimpression (scène ortho dédiée, après la scène
        // principale). render() gère lui-même autoClear/clearDepth.
        // ⚠️⚠️ PAS DE SECOND DESSIN SI LA PASSE S'EN CHARGE DÉJÀ. Sous le
        // moteur unifié, dessiner après le quad de sortie DÉTRUIT le
        // composite , l'occlusion devenait alors inerte, zéro pixel changé.
        // La couche compose donc la boussole dans son graphe, et le dit.
        if (v.compass?.visible && !onLogo && coucheRendue?.dessineLaBoussole !== true) {
            v.compass.render();
        }

        this._rapporterTempsImage(now, _mesureFrame, _tFrame0);

        if (_chr) _chr.ajouter('rendu', performance.now() - _tRendu);
    }

    /**
     * Rendu principal : saute l'image si rien n'a changé, la dessine sinon.
     */
    _rendre(c) {
        const v = this.v;
        const { chr: _chr } = c;

        const _mustDraw = this._doitDessiner(c);

        if (!_mustDraw) {
            v._framesSkipped = (v._framesSkipped || 0) + 1;
            _chr?.imageEvitee();
        } else {
            this._dessinerImage(c);
        }
    }
    // ─────────────────────────────────────────────────────────────────
    // Clip planes dynamiques
    // ─────────────────────────────────────────────────────────────────

    /**
     * Recalcule near/far chaque frame selon la distance caméra→bbox du modèle.
     *
     * near = max(distSurface × 0.01, D × 1e-5)
     *   – 1 % de la surface la plus proche ; jamais de clipping en approche normale.
     *   – plancher absolu = 10 µm par mètre de modèle pour éviter le z-fighting.
     *
     * far = min(distFar × 3, near × 100 000)
     *   – couvre l'ensemble de la scène avec marge × 3.
     *   – ratio near/far ≤ 100 000 : précision depth buffer 24 bits conservée.
     *   – minimum = diamètre du modèle (toujours visible en vue d'ensemble).
     */
    _updateClipPlanes(cam) {
        const v = this.v;

        // ⚠️ LE CIEL SE CALE AVANT LE GARDE, et c'est délibéré : celui-ci sort
        // tant que la boîte du modèle est vide, c'est-à-dire pendant tout le
        // chargement , or le ciel, lui, est déjà à l'écran. Il travaille sur le
        // `far` de l'image précédente, une grandeur qui ne varie que lentement.
        v.sceneManager?.majCielSurCamera?.(cam);

        const bbox = v._clipBbox;
        if (!bbox || bbox.isEmpty() || !cam) return;

        // distance point→bbox : 0 si la caméra est à l'intérieur
        const nearDist = bbox.distanceToPoint(cam.position);
        const D        = v._clipDiameter || 1;
        const sphere   = v._clipSphere;

        // distance à l'extrémité la plus lointaine du modèle
        const farDist = sphere
            ? cam.position.distanceTo(sphere.center) + sphere.radius
            : D;

        // physicalMinDist est le stop physique des contrôles ; near doit rester
        // en-dessous pour que la surface visible depuis la distance de blocage
        // ne soit pas clippée.
        const pMin  = v._physicalMinDist ?? 0;
        const near  = Math.max(nearDist * 0.01, pMin * 0.05, D * 1e-5, 0.0001);

        // Le facteur de base, 3, est calibré pour le modèle seul : il cadre le
        // far au plus juste, ce qui préserve la précision du tampon de
        // profondeur. Un module l'élargit par le point `facteurPlanLointain`
        // (le fond cartographique le porte à 12) ; le plafond near*100000
        // ci-dessous reste le garde-fou.
        const farMul = v.boucle.facteurPlanLointain();
        const far  = Math.max(
            Math.min(farDist * farMul, near * 100000),
            D,          // voir tout le modèle depuis n'importe où
            near + 1.0  // garantie plancher
        );

        // updateProjectionMatrix est coûteux — seulement si l'écart dépasse 5 %
        if (Math.abs(cam.near / near - 1) > 0.05 || Math.abs(cam.far / far - 1) > 0.05) {
            cam.near = near;
            cam.far  = far;
            cam.updateProjectionMatrix();
        }
    }

    // ─────────────────────────────────────────────────────────────────
    // Helpers power management
    // ─────────────────────────────────────────────────────────────────

    setLowPowerMode(enabled = true) {
        const v = this.v;
        if (v.isLoading && enabled) return;
        const want = !!enabled;
        if (v._lowPowerMode === want) return;
        v._lowPowerMode = want;
        console.log(`⚙️ Mode "Low Power" ${want ? 'activé' : 'désactivé'}.`);
        // La chaine qu'on remplace est annulee par l'ordonnanceur lui-meme,
        // donc relancer est sans danger. Le garde d'origine sur `renderLoopId`
        // ratait de toute facon le cas d'un identifiant perime laisse non nul
        // par une chaine morte.
        if (!want && !v._superLowPower) this._planifier();
    }

    _enterSuperLow() {
        const v = this.v;
        if (v.renderLoopId) {
            cancelAnimationFrame(v.renderLoopId);
            v.renderLoopId = null;
        }
        if (v._lowPowerTimerId) {
            clearTimeout(v._lowPowerTimerId);
            v._lowPowerTimerId = null;
        }
        v._superLowPower = true;
        if (!v._superLowTimer) {
            v._superLowTimer = setInterval(() => {
                // Appeler update() même sans rendu pour que les tuiles encore à charger
                // (ex. LOD fin non encore demandé car SSE > errorTarget) puissent progresser.
                // Si des jobs démarrent, le rendu reprend immédiatement.
                if (v.tilesRenderer && v.camera) {
                    v.tilesRenderer.update();
                    const jobs = resteDuTravail(v.tilesRenderer);
                    if (jobs > 0) {
                        this._exitSuperLowAndWake("tiles actives");
                        return;
                    }
                }
                if (performance.now() - (v._lastInteraction || 0) < 300) {
                    this._exitSuperLowAndWake("activité DOM");
                } else if ((v._autoSSE?.moveSpeed ?? 0) > 2.0) {
                    this._exitSuperLowAndWake("moveSpeed>2");
                }
            }, 500);
        }
    }

    /**
     * ⚠️⚠️ UNE SEULE CHAINE DE BOUCLE, ET IL EN VIVAIT PLUSIEURS.
     *
     * Chaque entree dans `loop()` replanifiait un successeur sans jamais
     * annuler celui qu'elle remplacait : `v.renderLoopId` etait ECRASE, et
     * l'ancienne image d'animation restait en vol. Tout appel a
     * `_exitSuperLowAndWake` , quarante occurrences rien que dans
     * `UIManager.js`, une par curseur , ajoutait donc une chaine, et rien
     * ne les resorbait avant dix secondes d'immobilite complete.
     *
     * Sans ce garde, les chaines concurrentes s'accumulent avec chaque
     * reveil (3 au repos, 6 apres deux cents). Elles ne dessinent pas ,
     * l'accumulateur
     * les en empeche , mais chacune execute `controls.update()`,
     * et `loader.tick()` a chaque image.
     *
     * Le numero de serie rend l'invariant impossible a contourner : une
     * planification plus recente invalide toutes les precedentes, qui sortent
     * en silence. C'est plus sur qu'un `cancelAnimationFrame`, dont
     * l'identifiant peut deja etre perime.
     *
     * @param {number} delaiMs 0 pour la prochaine image, sinon un delai en ms
     */
    _planifier(delaiMs = 0) {
        const v = this.v;
        const serie = (v._boucleSerie = (v._boucleSerie || 0) + 1);

        const entrer = () => {
            if (v._boucleSerie !== serie) return;   // une chaine plus recente a pris la main
            v.renderLoopId = null;
            v._lowPowerTimerId = null;
            v._wakeupPending = false;
            this.loop();
        };

        if (v.renderLoopId) { cancelAnimationFrame(v.renderLoopId); v.renderLoopId = null; }
        if (v._lowPowerTimerId) { clearTimeout(v._lowPowerTimerId); v._lowPowerTimerId = null; }

        // ⚠️ `_wakeupPending` reste maintenu : sept endroits le lisent pour
        // savoir s'il faut relancer la boucle. `entrer` le remet a faux AVANT
        // `loop()`, donc si celle-ci sort en veille sans replanifier, il vaut
        // faux et `_pokeActivity` peut reveiller. C'est cet enchainement, et
        // non un drapeau de plus, qui evite une veille dont on ne sortirait pas.
        v._wakeupPending = true;
        if (delaiMs > 0) v._lowPowerTimerId = setTimeout(entrer, delaiMs);
        else             v.renderLoopId = requestAnimationFrame(entrer);
    }

    /**
     * La mise en veille est-elle permise a cet instant ?
     *
     * ⚠️ `_noIdleUntil` EXISTAIT ET LA VEILLE L'IGNORAIT. Ce garde etait lu par
     * le mode basse consommation (deux fois) et par personne d'autre : la veille
     * ne consultait que `_lastInteraction`. Les huit secondes de grace posees a
     * la fin du chargement par `ModelLoader.js` ne la retardaient donc pas
     * d'une milliseconde.
     *
     * ⚠️ ET LA GRACE D'APRES CHARGEMENT NE SE COMPTE PAS EN SECONDES SEULES.
     * Ce qui gene l'utilisateur est le PREMIER geste sur un modele qu'il vient
     * de regarder se charger : on reste donc eveille tant qu'il n'a pas
     * manipule, avec un plafond pour qu'un onglet oublie finisse par dormir.
     */
    _veilleAutorisee(now) {
        const v = this.v;
        if (now < (v._noIdleUntil || 0)) return false;
        if (!v._interactionDepuisChargement
            && (now - (v._modelePretA || 0)) < GRACE_APRES_CHARGEMENT) return false;
        return true;
    }

    _exitSuperLowAndWake(reason = "") {
        const v = this.v;
        // ⚠️⚠️ NE JOURNALISER QUE LES VRAIS REVEILS.
        //
        // Cette methode est appelee par QUARANTE gestionnaires d'interface,
        // un par curseur, et la plupart du temps la boucle tourne deja : il n'y
        // a alors rien a reveiller. Journaliser sans condition produisait une
        // ligne PAR EVENEMENT, donc des centaines pendant un simple glisse ,
        // et la console serait noyée.
        //
        // Deux consequences, et la seconde est la pire : `console.log` n'est pas
        // gratuit quand les outils de developpement sont ouverts, et surtout les
        // messages qui comptent deviennent introuvables.
        const dormait = v._superLowPower === true;
        if (v._superLowTimer) { clearInterval(v._superLowTimer); v._superLowTimer = null; }
        if (v._lowPowerTimerId) { clearTimeout(v._lowPowerTimerId); v._lowPowerTimerId = null; }
        v._superLowPower = false;
        const _now = performance.now();
        v._lastInteraction = _now;
        v._lastMoveDetected = _now;
        v._noIdleUntil = _now + 2000;
        this._planifier();
        if (v._lowPowerMode) this.setLowPowerMode(false);
        if (reason && dormait) console.log("🚀 Réveil :", reason);
    }

    // ─────────────────────────────────────────────────────────────────
    // Helpers tiles stats
    // ─────────────────────────────────────────────────────────────────

    _isFrustumFullyReady() {
        const tr = this.v.tilesRenderer;
        if (!tr || !tr.root || !this.v.camera) return false;
        const lp = tr.loadProgress ?? 0;
        const activeJobs = resteDuTravail(tr);
        return activeJobs === 0 && lp > 0.97;
    }

    getTileStats() {
        const tr = this.v.tilesRenderer;
        if (!tr) return { downloading: 0, parsing: 0, visible: 0 };
        return {
            downloading: tr.stats?.downloading ?? 0,
            parsing: tr.stats?.parsing ?? 0,
            visible: tr.visibleTiles?.size ?? 0
        };
    }

    /**
     * Dénominateur du ratio frustum : tuiles que la sélection de LOD vise dans la
     * vue courante, chargées ou non. Alimente `_frustumRatio`, l'une des cinq
     * conditions de la porte de descente du SSE.
     *
     * Les champs de tuile lus ici vivent dans `tile.internal` et
     * `tile.traversal` (`tile.__depth` et `tile.__wasUsedThisFrame` n'existent
     * nulle part dans la 3d-tiles-renderer 0.4.27).
     *
     * ⚠️ Le dénominateur doit rester un vrai signal : un repli qui n'accepterait
     * que les tuiles DÉJÀ CHARGÉES ou visibles le ferait suivre le numérateur,
     * `_frustumRatio` resterait proche de 1 et la condition `>= 0.75` de la
     * porte de descente serait presque toujours vraie. Le filtre est donc
     * `usedLastFrame`.
     * D'où l'interrupteur, pour revenir au comportement d'avant sans reconstruire :
     *   window.__tegulaFrustumRatioLegacy = true
     *
     * Piste non retenue pour ne pas mêler deux changements : la bibliothèque
     * calcule déjà `tile.traversal.inFrustum` (« within the camera frustum on the
     * last update »). L'utiliser rendrait tout le test de frustum ci-dessous
     * inutile, y compris ses allocations par tuile (`new THREE.Sphere`).
     */
    getPotentialVisibleTiles() {
        const v = this.v;
        if (!v.tilesRenderer || !v.tilesRenderer.root) return 0;
        const cam = v.activeCam || v.camera;
        if (!cam) return 0;
        const legacy = (typeof window !== 'undefined' && window.__tegulaFrustumRatioLegacy === true);

        // ⚠️⚠️ LE FRUSTUM EST CELUI DE LA BIBLIOTHÈQUE, on ne le reconstruit PAS.
        //
        // Un `THREE.Frustum` bâti à la main (`group.matrixWorld`
        // prémultiplié par `camera.matrixWorldInverse` puis par
        // `camera.projectionMatrix`) a le bon repère mais pas la bonne CLASSE :
        //
        //     OBB.intersectsFrustum( frustum ) {
        //         return this._intersectsPlaneShape( frustum.planes, frustum.points );
        //     }
        //
        // ⚠️ **`frustum.points`** , or un `THREE.Frustum` ne porte que `planes`.
        // La bibliothèque emploie un `ExtendedFrustum`, qui tient aussi les huit
        // sommets. D'où, à chaque mouvement du curseur,
        // « Cannot read properties of undefined (reading '0') » **dans son code**,
        // pas dans le nôtre , un symptôme qui n'accuse pas sa cause.
        //
        // `tilesRenderer.cameraInfo` est public et chaque entrée porte le frustum
        // qu'elle recalcule à chaque `update()`, dans le repère de la racine du
        // groupe. Bonne classe, bon repère, déjà à jour, et gratuit.
        //
        // ⚠️ Il peut avoir jusqu'à 60 ms de retard depuis que la traversée est
        // bridée en déplacement. Sans conséquence : ce ratio n'est calculé que
        // toutes les 250 ms.
        const frustum = v.tilesRenderer.cameraInfo?.[0]?.frustum;
        if (!frustum) return 0;

        const visibleSet = v.tilesRenderer.visibleTiles || v.tilesRenderer._visibleTiles || null;
        let count = 0;

        // ⚠️⚠️ ON N'ARPENTE PLUS L'ARBRE ENTIER.
        //
        // `tilesRenderer.traverse(cb)` visite TOUS les nœuds préprocessés , 53 455
        // sur « Arbanats » , et son troisième argument vaut `true` par défaut,
        // donc il appelle `ensureChildrenArePreprocessed(tile, true)` sur chacun :
        // le préprocessing est forcé en immédiat, ce qui court-circuite la file et
        // le plafond de 250 nœuds par image que la bibliothèque s'impose
        // (`TilesRendererBase.traverse`, sa ligne 790).
        //
        // Or le rappel ci-dessous ne retient que les tuiles `usedLastFrame`,
        // c'est-à-dire exactement ce que la bibliothèque tient DÉJÀ dans
        // `usedSet` , quelques centaines d'entrées. On parcourait donc des
        // dizaines de milliers de nœuds pour en compter quelques centaines,
        // quatre fois par seconde, pendant toute la durée d'un geste.
        //
        // ⚠️ `usedSet` EST RECONSTRUIT À CHAQUE `update()` (`TilesRendererBase`,
        // ses lignes 916-917) et notre calcul vit dans le même tick de 250 ms :
        // les deux sont donc en phase, et le contenu est celui de la dernière
        // sélection de niveau, ce que le filtre `usedLastFrame` demandait déjà.
        //
        // ⚠️ LE MODE HÉRITÉ GARDE LE PARCOURS, parce que son filtre est
        // différent , il accepte une tuile chargée ou visible même non utilisée,
        // donc hors de `usedSet`. `&frustumRatioLegacy` reste ainsi un vrai
        // retour arrière, et non une seconde implémentation qui divergerait.
        const usedSet = v.tilesRenderer.usedSet;
        if (!legacy && usedSet && usedSet.size >= 0) {
            usedSet.forEach((tile) => {
                const bv = tile.engineData?.boundingVolume;
                if (!bv?.intersectsFrustum) return;
                const depth = tile.internal?.depth;
                if (depth != null && depth <= 1) return;
                if (bv.intersectsFrustum(frustum)) count++;
            });
            return count;
        }

        // ⚠️ `false` EN TROISIÈME ARGUMENT : même dans le chemin hérité, rien ne
        // justifie de forcer le préprocessing de tout l'arbre pour un simple
        // comptage. La file et son plafond retrouvent leur rôle.
        v.tilesRenderer.traverse((tile) => {
            // ⚠️⚠️ `tile.engineData.boundingVolume`, ET SURTOUT PAS
            // `tile.boundingVolume`.
            //
            // Deux pièges, tous deux silencieux :
            //
            //  1. l'ancien code testait `bv.sphere instanceof THREE.Sphere` sur
            //     `tile.boundingVolume`, qui est le **JSON brut** du
            //     `tileset.json` , `sphere` y est un tableau de QUATRE nombres.
            //     La branche était donc **morte** ;
            //  2. et il transformait `bv.box` par la seule matrice du groupe,
            //     alors que ces douze nombres sont exprimés dans le repère
            //     **propre de la tuile**. La position était fausse pour toute
            //     tuile portant sa propre transformation.
            //
            // ⚠️ ET LE CAS `region` N'ÉTAIT PAS TRAITÉ DU TOUT , or c'est celui
            // de **tous les tilesets Mago**, donc de nos nuages de points et de
            // nos IFC. Aucune branche ne matchait, `count` valait 0, donc
            // `_potentialVisible` retombait sur son plancher de 1 et
            // `_frustumRatio` valait **1 par construction**. La condition
            // `>= 0.75` de la porte de descente était toujours vraie.
            //
            // La bibliothèque construit, elle, un `TileBoundingVolume` en
            // appliquant la transformation accumulée de la tuile, gère les trois
            // formes , sphère, boîte orientée, région , et expose le test de
            // frustum exact. On s'en sert au lieu de l'approximer par une sphère.
            const bv = tile.engineData?.boundingVolume;
            if (!bv?.intersectsFrustum) return;

            // Racine et premier niveau exclus : toujours dans le champ, ils
            // diluent le dénominateur sans rien apprendre.
            const depth = tile.internal?.depth;
            if (depth != null && depth <= 1) return;

            const usedLastFrame = tile.traversal?.usedLastFrame;
            if (!legacy && usedLastFrame !== undefined) {
                if (!usedLastFrame) return;
            } else {
                const isReallyLoaded = !!(tile.engineData && tile.engineData.scene);
                const isReallyVisible = visibleSet && visibleSet.has(tile);
                if (!isReallyLoaded && !isReallyVisible) return;
            }

            if (bv.intersectsFrustum(frustum)) count++;
        }, null, false);
        return count;
    }
}
