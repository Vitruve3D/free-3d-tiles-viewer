/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * ============================================================================
 *  RegulateurSSE.js , l'état et la régulation du seuil d'erreur adaptatif
 * ============================================================================
 *
 * Une instance de cette classe EST `viewer._autoSSE` : ses champs (`min`,
 * `max`, `preset`, `moveSpeed`, `sizeFactor`…) restent lus tels quels par le
 * reste du viewer, et les écritures extérieures passent par les méthodes
 * `poserPlancher`, `poserPreset`, `appliquerDefautNuage` et
 * `amorcerApresChargement`.
 *
 * `regler(v, now, boucle)` est appelée à chaque image par `TegulaRenderLoop` :
 * elle calibre le facteur de taille, puis, quatre fois par seconde, mesure le
 * mouvement de la caméra et pose `tilesRenderer.errorTarget`.
 *
 * ⚠️ C'est le code le plus calibré du projet : chaque seuil a été réglé par
 * mesure. Ne rien y changer sans rejouer `e2e_finesse_prereglages`,
 * `e2e_porte_rendu` et `sonde_revelation`.
 *
 * ⚠️ « Un préréglage est choisi » se lit sur `preset`, jamais sur `min === max`.
 * ⚠️ Le seuil de révélation (`seuilRevelation`) n'est PAS le plancher du SSE :
 * l'un dit quand présenter le modèle, l'autre jusqu'où raffiner.
 *
 * Dépendances : three, shared/Utils.js, shared/FilesTuiles.js,
 * shared/ReglagesEssai.js. Aucun accès au DOM.
 * ============================================================================
 */
import * as THREE from 'three';
import { getModelSize, computeLoadingProgress, seuilRevelation, lireMaxJobs } from '../shared/Utils.js';
import { resteDuTravail, enAttente } from '../shared/FilesTuiles.js';
import { _MONTEE_MAILLAGE } from '../shared/ReglagesEssai.js';

/** Période de l'ajustement du `errorTarget`, en millisecondes (~4 fois par seconde). */
const PERIODE_AJUSTEMENT_MS = 250;

/** Vitesse de caméra au-delà de laquelle le mouvement est « rapide », avant échelle. */
const VITESSE_HAUTE = 42;

/** Vitesse sous laquelle la phase fine peut démarrer, avant échelle. */
const VITESSE_DEBUT_FIN = 20;

/** Vitesse sous laquelle la caméra est tenue pour immobile, avant échelle. */
const VITESSE_IMMOBILE = 3.0;

/** Part d'occupation visée des files de téléchargement pendant la descente. */
const CHARGE_CIBLE_FILES = 0.70;

/** Palier maximal de décimation des nuages (un quart des points au pire). */
const DECIMATION_MAX = 4;

export class RegulateurSSE {
    /** @param {number} plancher - plancher initial du seuil (`plancherMaillage()`). */
    constructor(plancher) {
        this.base = 36;
        // ⚠️ MAILLAGES ET BIM SEULEMENT : les nuages écrasent min/max juste
        // après, dans `_tuneQueuesForPointCloud` (appliquerDefautNuage).
        this.min = plancher;
        this.max = 45;
        this.fpsLow = 15;
        this.fpsHigh = 30;
        this.camPosLast = new THREE.Vector3();
        this.camQuatLast = new THREE.Quaternion();
        this.moveSpeed = 0;
        this.lastAdjust = 0;
        this._stillSince = 0;
        this._lastHighSpeed = 0;
        this._cooldownDelay = 1500;
        this._lastFullRefine = 0;
        this._lockUntilFullRefine = false;
        this.disabled = false;
    }

    /** Filet pour un viewer dont la boucle n'a pas posé l'état (jamais vrai en pratique). */
    static parDefaut(v) {
        const r = new RegulateurSSE(12);
        r.base = v.tilesRenderer?.errorTarget ?? 12;
        r.max = 50;
        r.sizeFactor = undefined;
        r.fpsLow = undefined;
        r.fpsHigh = undefined;
        r._stillSince = undefined;
        r._lastHighSpeed = undefined;
        r._cooldownDelay = undefined;
        r._lastFullRefine = undefined;
        r._lockUntilFullRefine = undefined;
        r.disabled = undefined;
        return r;
    }

    // ── Écritures extérieures ──────────────────────────────────────────

    /** Pose le plancher du seuil (ModelLoader). */
    poserPlancher(min) {
        this.min = min;
    }

    /**
     * Applique un préréglage de finesse choisi : plancher = seuil, plafond
     * conservé (jamais figé), et le choix se déclare par `preset`.
     */
    poserPreset(errorTarget) {
        this.min = errorTarget;
        this.max = Math.max(errorTarget, 12);
        this.preset = errorTarget;
    }

    /** Défaut d'un nuage de points : un préréglage, mais « rien n'est choisi ». */
    appliquerDefautNuage(defaut) {
        this.min = defaut;
        this.max = Math.max(defaut, 12);
        this.disabled = false;
        this.preset = null;
    }

    /** Remet le suivi de mouvement à zéro à l'arrivée d'un nouveau modèle. */
    amorcerApresChargement(camera) {
        this.camPosLast.copy(camera.position);
        this.camQuatLast.copy(camera.quaternion);
        this.moveSpeed = 0;
        this._primed = true;
        this._justLoadedModel = true;
    }

    // ── Régulation ─────────────────────────────────────────────────────

    /**
     * Point d'entrée, appelé à chaque image : calibre à chaque image, puis ajuste quatre fois par seconde.
     * `boucle` est la `TegulaRenderLoop` (statistiques de tuiles pour le HUD).
     */
    regler(v, now, boucle) {
        this._recalibrerApresChargement(v);
        if (v.tilesRenderer && v.camera && !v._isDestroyed) {
            this._calibrer(v);
            if (now - this.lastAdjust > PERIODE_AJUSTEMENT_MS) {
                this.lastAdjust = now;
                this._ajuster(v, now, boucle);
            }
        }
    }

    /**
     * Un ajustement du `errorTarget` (~4 fois par seconde).
     */
    _ajuster(v, now, boucle) {
        const { refCam, rotDelta } = this._mesurerMouvement(v, now);
        const k = this._contexte(v, now, refCam, rotDelta);
        if (v.isLoading) this._regulerChargement(v);
        else if (this.disabled) this._regulerFige(v);
        else this._regulerNavigation(v, now, boucle, k);
        this._ajusterTailleDynamique(v);
        this._hud(v, now, boucle, k);
    }

    /**
     * Recalibre le facteur de taille une fois le modèle chargé à 90 %,
     * quand la première calibration s'est faite sur une taille encore partielle.
     */
    _recalibrerApresChargement(v) {
        // ⚠️⚠️ LA GARDE PASSE AVANT L'APPEL.
        //
        // `getModelSize` fait un `Box3().setFromObject(group)` : un parcours
        // récursif de tout le graphe des tuiles, avec `updateWorldMatrix` et une
        // boîte transformée par maillage. Il était appelé À CHAQUE IMAGE, et la
        // condition qui le rend inutile , `sizeFactor` déjà calibré , n'était
        // testée qu'APRÈS, sur son résultat.
        //
        // Or `sizeFactor` dépasse 0,6 dès la première calibration et n'y revient
        // jamais : la branche ne servait donc plus à rien passé les premières
        // secondes, mais on payait le parcours 60 fois par seconde jusqu'à la
        // fermeture du modèle. Sur « Arbanats » cela portait sur 881 objets.
        //
        // Le test est purement local (une lecture de champ), il peut passer
        // devant sans rien changer au résultat.
        if (v.tilesRenderer && v.tilesRenderer.loadProgress > 0.9
                && (this.sizeFactor ?? 0) <= 0.6) {
            const { maxSize } = getModelSize(v.tilesRenderer);
            if (maxSize > 1.0) {
                let newFactor = THREE.MathUtils.clamp(0.6 + 1.2 * Math.log10((maxSize + 5) / 10), 0.6, 3.0);
                if (Math.abs(newFactor - (this.sizeFactor ?? 0)) > 1e-3) {
                    this.sizeFactor = newFactor;
                    console.info(`🔁 AutoSSE recalibré après chargement : maxSize=${maxSize.toFixed(2)} m → scaleFactor=${newFactor.toFixed(2)}`);
                }
            }
        }
    }

    /**
     * Calibre `sizeFactor` sur la taille du modèle, puis en déduit `dynamicBoost`.
     * ⚠️ Jamais sur une taille inconnue : voir le commentaire dans le corps.
     */
    _calibrer(v) {
        const needRecalibrate =
            !this.sizeFactor ||
            this.sizeFactor < 0.6 ||
            (this._lastModelUUID !== v.tilesRenderer.group?.uuid);
        if (needRecalibrate && v.tilesRenderer.group) {
            const { maxSize, connu } = getModelSize(v.tilesRenderer);

            // ⚠️⚠️ NE PAS CALIBRER SUR UNE TAILLE INCONNUE.
            //
            // Tant qu'aucune tuile n'est arrivee, `getModelSize` rend son repli
            // d'UN METRE , indistinguable d'un vrai petit objet. Le SSE se
            // calibrait donc a `scaleFactor=0.60` pendant environ une seconde et
            // demie, avant de se corriger a 1,69 quand la vraie taille de 75,41 m
            // devenait connue. Constate sur « Blasimon ».
            //
            // ⚠️ ATTENDRE EST PLUS SUR QUE DEVINER : tous les consommateurs de
            // `sizeFactor` ont un repli a **1,0**, une valeur neutre , meilleure
            // que le 0,60 calcule sur un faux metre, qui sous-estime le modele.
            //
            // ⚠️ Et le calibrage n'est pas perdu : `_recalibrerApresChargement`,
            // appelée juste avant, teste
            // `(sizeFactor ?? 0) <= 0.6`, donc il prend le relais des que la
            // taille est connue. C'est ce qui rend l'attente sans consequence.
            if (!connu) {
                if (!this._calibrageDiffere) {
                    this._calibrageDiffere = true;
                    console.info('⏳ AutoSSE : calibrage differe, taille du modele pas encore connue');
                }
            } else {
                const sf = THREE.MathUtils.clamp(0.6 + 1.2 * Math.log10((maxSize + 5) / 10), 0.6, 3.0);
                this.sizeFactor = sf;
                this._lastModelUUID = v.tilesRenderer.group?.uuid;
                this._calibrageDiffere = false;
                console.info(`🧩 AutoSSE calibré : modèle maxSize=${maxSize.toFixed(1)} m → scaleFactor=${sf.toFixed(2)}`);
            }
        }
        this.dynamicBoost = this.sizeFactor > 2.2
            ? THREE.MathUtils.clamp((this.sizeFactor - 2.2) / 1.0, 0, 1)
            : 0;
    }

    /**
     * Met à jour `moveSpeed` (moyenne mobile) depuis le déplacement de la caméra.
     * Rend la caméra de référence et l'écart de rotation, que la suite réutilise.
     */
    _mesurerMouvement(v, now) {
                const refCam = v.activeCam || v.camera;
                const camPos = refCam.position;
                const camQuat = refCam.quaternion;
                let moveSpeedRaw = 0;
                let rotDelta = 0;

                if (!this._primed) {
                    this.camPosLast.copy(camPos);
                    this.camQuatLast.copy(camQuat);
                    this.moveSpeed = 0;
                    this._primed = true;
                } else {
                    const dist = camPos.distanceTo(this.camPosLast);
                    rotDelta = camQuat.angleTo(this.camQuatLast);
                    moveSpeedRaw = dist * 60 + rotDelta * 120;
                    this.camPosLast.copy(camPos);
                    this.camQuatLast.copy(camQuat);
                }
                if (now < (v._suppressMoveSpeedUntil || 0)) moveSpeedRaw = 0;
                // Decay rapide quand la caméra est vraiment immobile (factor 0.5 vs 0.8)
                const _decayFactor = moveSpeedRaw < 0.01 ? 0.5 : 0.8;
                this.moveSpeed = _decayFactor * this.moveSpeed + (1 - _decayFactor) * moveSpeedRaw;
        return { refCam, rotDelta };
    }

    /**
     * Seuils de vitesse, délais et EMA de progression de ce tick, tous échelonnés
     * par `sizeFactor`. Rend l'objet que lisent les étages suivants.
     */
    _contexte(v, now, refCam, rotDelta) {
                const f = this.sizeFactor ?? 1.0;
                const b = 1.0 - 0.3 * (this.dynamicBoost ?? 0);
                const HIGH_SPEED_THRESHOLD = VITESSE_HAUTE * f * b;
                const FINE_START_SPEED = VITESSE_DEBUT_FIN * f * b;
                const IMMOBILE_SPEED = VITESSE_IMMOBILE * f;

                const camTarget = v.controls?.target || new THREE.Vector3(0, 0, 0);
                const camDistNow = refCam.position.distanceTo(camTarget);
                if (!this.lastCamDist) this.lastCamDist = camDistNow;
                const distDelta = Math.abs(camDistNow - this.lastCamDist);
                const isZooming = distDelta > 0.15 * f && rotDelta < 0.02;
                this.lastCamDist = camDistNow;

                let STABILIZATION_DELAY, COOLDOWN_HOLD_TIME, REFINE_COOLDOWN;
                if (f < 0.9) {
                    STABILIZATION_DELAY = 300; COOLDOWN_HOLD_TIME = 400; REFINE_COOLDOWN = 300;
                } else if (f < 1.5) {
                    STABILIZATION_DELAY = 700; COOLDOWN_HOLD_TIME = 700; REFINE_COOLDOWN = 700;
                } else {
                    const _b = 1.0 - 0.25 * (this.dynamicBoost ?? 0);
                    STABILIZATION_DELAY = 650 * _b; COOLDOWN_HOLD_TIME = 650 * _b; REFINE_COOLDOWN = 650 * _b;
                }

                const lp = v.tilesRenderer.loadProgress ?? 0;
                // EMA asymétrique : monte vite (α=0.4) pour ne pas retarder la descente,
                // descend lentement (α=0.05) pour absorber les oscillations brèves.
                if (this._lpEma == null) {
                    this._lpEma = lp;
                } else {
                    const _lpAlpha = lp > this._lpEma ? 0.4 : 0.05;
                    this._lpEma = _lpAlpha * lp + (1 - _lpAlpha) * this._lpEma;
                }
                const loadProgressEma = this._lpEma;
        return { f, HIGH_SPEED_THRESHOLD, FINE_START_SPEED, IMMOBILE_SPEED, camDistNow,
                 distDelta, isZooming, STABILIZATION_DELAY, COOLDOWN_HOLD_TIME,
                 REFINE_COOLDOWN, loadProgressEma };
    }

    /**
     * Pendant le chargement, le seuil de présentation fait plancher, pas `min`.
     */
    _regulerChargement(v) {
        // ⚠️⚠️ PENDANT LE CHARGEMENT, C'EST LE SEUIL DE PRÉSENTATION
        // QUI FAIT PLANCHER, et non `_autoSSE.min`.
        //
        // Cette branche écrivait le plancher directement, quatre fois
        // par seconde. Le plafonnement posé dans le `else` (voir
        // `targetLow`) ne pouvait donc RIEN plafonner : il n'est
        // atteint que lorsque `isLoading` retombe à faux, et
        // `_logoHidden` est alors déjà vrai, ce qui annule sa propre
        // condition. Écrit, juste, et hors du chemin d'exécution ,
        // le neuvième garde mort de la série.
        //
        // Conséquence mesurable : on réclamait le niveau 8 dès la
        // première seconde, soit de l'ordre de quatre fois plus de
        // tuiles qu'à 15, pour une image que personne ne voit encore.
        // Les files ne se vidaient jamais 300 ms d'affilée, et c'était
        // le garde-fou de 12 s qui finissait par révéler , d'où le
        // « temps très très long » constaté sur « blasimon ».
        //
        // ⚠️⚠️ LES NUAGES NE SONT PAS EXCLUS.
        // Exclus, ils réclameraient leur plancher de 5 dès la première
        // milliseconde, sur des tuiles de 248,7 ko , soit environ
        // 2,3 niveaux de LOD de plus qu'un maillage, pour une image
        // que personne ne voit encore. C'est exactement le défaut
        // que le bloc ci-dessus décrit pour les maillages, resté
        // ouvert sur l'autre moitié du catalogue.
        //
        // RETOUR ARRIÈRE : `&sse=15` rend les deux valeurs égales
        // pour un maillage, `&revelation_nuage=5` pour un nuage.
        const _minCharge = Number.isFinite(this.min) ? this.min : 15;
        const etMinHard = Math.max(
            _minCharge,
            seuilRevelation(v.ModelType === 'pointCloud'),
        );
        if (v.tilesRenderer.errorTarget !== etMinHard) v.tilesRenderer.errorTarget = etMinHard;
        this._holdHighUntil = 0;
        this._lastHighSpeed = 0;
        this._pendingFineStart = 0;
    }

    /**
     * SSE désactivé : `errorTarget` figé à `min`.
     */
    _regulerFige(v) {
        // SSE désactivé : errorTarget figé à etMin — pas de montée pendant les
        // déplacements, pas de descente progressive. Utile pour comparer le
        // comportement brut du renderer sans régulation dynamique.
        const etFixed = this.min ?? 10;
        if (v.tilesRenderer.errorTarget !== etFixed) v.tilesRenderer.errorTarget = etFixed;
    }

    /**
     * Bornes de la régulation et garde anti-dégradation : état de départ de l'étage.
     */
    _cadrer(v) {
                const isPC = v.ModelType === 'pointCloud';
                const current = v.tilesRenderer.errorTarget ?? this.base;
                const targetHigh = this.max;

                // ⚠️⚠️ TANT QUE LE VOILE EST LEVÉ, ON NE DESCEND PAS SOUS LE
                // SEUIL DE PRÉSENTATION.
                //
                // Sinon la régulation continue de réclamer des tuiles, les
                // files ne se vident jamais 300 ms d'affilée, `queuesStable`
                // reste faux, et le voile n'est JAMAIS levé , barre collée à
                // 94 %. Corriger le seul seuil de `readyToShow` ne suffit
                // pas : c'est ce second chemin qui bloquait ensuite.
                //
                // L'ordre voulu est : descendre à 15, laisser les files se
                // vider, lever le voile, PUIS reprendre la descente vers le
                // plancher sous les yeux de l'utilisateur.
                //
                // ⚠️⚠️ ET LES NUAGES EN ONT AUTANT BESOIN. Sans ce plafond, corriger le seul
                // seuil de `readyToShow` n'aurait servi à rien pour eux : la
                // régulation aurait repris sa descente vers 5 pendant que le
                // voile est encore posé, les files ne se seraient jamais
                // tues 300 ms, et le voile ne se serait pas levé. C'est le
                // second chemin, celui qui a coûté un tour de plus le
                // sur les maillages.
                const targetLow = (v._logoHidden !== true)
                    ? Math.max(this.min, seuilRevelation(isPC))
                    : this.min;
                let next = current;

                // Garde anti-dégradation : on ne monte errorTarget que si des tuiles
                // sont encore en cours de chargement. Si tout est déjà chargé et affiché,
                // monter déchargerait les tuiles fines → dégradation visuelle interdite.
                // Exception : mode ADD (nuages de points). Monter errorTarget en ADD ne
                // retire jamais les tuiles parentes — la montée est toujours safe.
                const _ascentDlJ = resteDuTravail(v.tilesRenderer);
                const _ascentPsJ = 0;
                const _ascentPrJ = 0;
                const _tilesSettled = (v.tilesRenderer.loadProgress ?? 0) >= 0.99
                    && (_ascentDlJ + _ascentPsJ + _ascentPrJ) === 0;
                const _ascentBlocked = !isPC && _tilesSettled;

        return { isPC, current, targetHigh, targetLow, next, _ascentDlJ, _ascentPsJ,
                 _ascentPrJ, _tilesSettled, _ascentBlocked };
    }

    /**
     * Montée du seuil au zoom ou à grande vitesse (nuages seulement) et suivi
     * du début de la phase fine.
     */
    _selonVitesse(v, now, k, e) {
        const { f, HIGH_SPEED_THRESHOLD, FINE_START_SPEED, isZooming, distDelta, camDistNow,
                COOLDOWN_HOLD_TIME } = k;
        const { isPC, current, targetHigh, targetLow, _ascentBlocked } = e;
        let next = e.next;

                if (isZooming) {
                    this._holdHighUntil = now + COOLDOWN_HOLD_TIME * 0.5;
                    // Mesh REPLACE : monter le SSE au zoom-arrière déchargerait les tuiles fines
                    // → effondrement visuel. Le renderer REPLACE choisit le bon LOD selon la
                    // distance sans aide. Seuls les nuages de points (ADD) bénéficient ici.
                    if (!_ascentBlocked && isPC) {
                        const zoomRatio = THREE.MathUtils.clamp(distDelta / (Math.max(camDistNow, 1) * 0.1 * f), 0, 1);
                        const zoomCap = targetLow + (targetHigh - targetLow) * (0.55 + 0.35 * zoomRatio);
                        if (current < zoomCap) {
                            next = Math.min(zoomCap, current + 1.0 + zoomRatio * 3.0);
                        }
                    }
                } else if (this.moveSpeed > HIGH_SPEED_THRESHOLD) {
                    // ⚠️ `_lastHighSpeed` et `_holdHighUntil` sont posés AVANT la
                    // garde, délibérément : `inHighHold`, `canRefine`,
                    // `REFINE_COOLDOWN` et `STABILIZATION_DELAY` continuent donc
                    // de fonctionner à l'identique pour les maillages. Seule la
                    // montée d'`errorTarget` est retirée, rien d'autre.
                    this._lastHighSpeed = now;
                    this._holdHighUntil = now + COOLDOWN_HOLD_TIME;
                    // ⚠️ `isPC` ICI AUSSI , voir `_MONTEE_MAILLAGE`
                    // (shared/ReglagesEssai.js). Symétrique de la branche zoom juste au-dessus.
                    if (!_ascentBlocked && (isPC || _MONTEE_MAILLAGE)) {
                        const speedExcess = THREE.MathUtils.clamp(
                            (this.moveSpeed - HIGH_SPEED_THRESHOLD) / HIGH_SPEED_THRESHOLD,
                            0, 1
                        );
                        const moveCap = targetLow + (targetHigh - targetLow) * (0.65 + 0.25 * speedExcess);
                        if (current < moveCap) {
                            next = Math.min(moveCap, current + 0.5 + speedExcess * 2.0);
                        }
                    }
                }

                const inHighHold = this._holdHighUntil && now < this._holdHighUntil;
                this._pendingFineStart ??= 0;
                if (this.moveSpeed > FINE_START_SPEED) {
                    this._pendingFineStart = 0;
                } else if (!this._pendingFineStart) {
                    this._pendingFineStart = now;
                }

        e.next = next;
        e.inHighHold = inHighHold;
    }

    /**
     * Ratio de frustum, immobilité et porte de descente.
     */
    _etatVue(v, now, boucle, k, e) {
        const { IMMOBILE_SPEED, loadProgressEma } = k;
        const { isPC, inHighHold, _ascentDlJ, _ascentPsJ, _ascentPrJ } = e;

                // Ratio frustum : tuiles visibles / tuiles potentielles dans le frustum.
                // Fix 3 — dénominateur lissé : quand errorTarget descend, getPotentialVisibleTiles
                // retourne immédiatement plus de tuiles (LOD plus fin) alors que visibleTiles n'a
                // pas encore suivi → ratio chute faussement. On lisse la hausse (α=0.3) mais on
                // accepte les baisses immédiatement (α=1) pour ne pas sur-estimer le dénominateur.
                // Fix 6 — pendant/juste après un zoom (inHighHold), getPotentialVisibleTiles compte
                // immédiatement les nouvelles tuiles enfants visées par la LOD selection (même non
                // chargées) alors que visibleTiles affiche encore les parents le temps qu'elles
                // arrivent → même chute artificielle du ratio, plus marquée qu'à errorTarget
                // constant. On lisse la hausse encore plus fort dans cette fenêtre (α=0.1 vs 0.3).
                const _potRaw = boucle.getPotentialVisibleTiles();
                v._cachedPotentialVisible = _potRaw;  // HUD : valeur brute
                if (this._potSmoothed == null) {
                    this._potSmoothed = _potRaw;
                } else {
                    const _potAlpha = _potRaw < this._potSmoothed ? 1.0 : (inHighHold ? 0.1 : 0.3);
                    this._potSmoothed = _potAlpha * _potRaw + (1 - _potAlpha) * this._potSmoothed;
                }
                const _potentialVisible = Math.max(1, Math.round(this._potSmoothed));
                // ⚠️ AVEC `displayActiveTiles`, `visibleTiles` COMPTE AUSSI LES TUILES
                // HORS CHAMP, gardées dans la scène pour leurs ombres : le ratio
                // serait gonflé et la porte de descente (>= 75 %) s'ouvrirait avant
                // que le frustum soit chargé. On ne compte que celles qui sont
                // réellement dans le champ , `traversal.visible` , ce qui rend
                // exactement la grandeur d'avant.
                let _visibleCount = 0;
                if (v._ombreHorsChamp) {
                    v.tilesRenderer.visibleTiles?.forEach((t) => { if (t.traversal?.visible) _visibleCount++; });
                } else {
                    _visibleCount = v.tilesRenderer.visibleTiles?.size ?? 0;
                }
                const _frustumRatio = THREE.MathUtils.clamp(_visibleCount / _potentialVisible, 0, 1);

                // Suivi de l'immobilité (réutilise _stillSince, initialisé à 0).
                if (this.moveSpeed < IMMOBILE_SPEED) {
                    if (!this._stillSince) this._stillSince = now;
                } else {
                    this._stillSince = 0;
                }
                const _immobileMs = this._stillSince ? (now - this._stillSince) : 0;

                // Porte de descente : frustum chargé à ≥ 75% OU progression globale ≥ 90%.
                // Signal frustum → réactif, spécifique à la vue.
                // Signal global  → filet de sécurité si getPotentialVisibleTiles sous-estime.
                // Nuages de points : loadProgress n'atteint jamais 0.90 (LRU) et le frustum
                // ratio reste bas tant que les tuiles fines ne sont pas chargées → deadlock.
                // Bypass temporel : si la caméra est immobile depuis > 800 ms, on autorise
                // la descente quel que soit l'état du frustum / du progrès global.
                // Fix 7 — loadProgress (TilesRendererBase) est 1 - (downloading+parsing)/inCacheSinceLoad,
                // un cumul global depuis le début de la session : des tuiles demandées lors d'une
                // vue précédente (grand angle, autre zone) et toujours en vol (leur téléchargement
                // n'est annulé que par éviction LRU, pas par la sortie du frustum) le maintiennent
                // bas indéfiniment sur un gros modèle, même quand la zone regardée est prête. Si les
                // files sont déjà inactives MAINTENANT (aucun job dl/parse/processNode en cours),
                // rien ne s'oppose à la descente — ce backlog historique n'a alors plus lieu de la
                // bloquer. Réutilise _ascentDlJ/_ascentPsJ/_ascentPrJ calculés plus haut.
                const _queuesIdle = (_ascentDlJ + _ascentPsJ + _ascentPrJ) === 0;
                const _readyToDescend = _frustumRatio >= 0.75 || loadProgressEma >= 0.90
                    || (isPC && _immobileMs > 800)
                    || (!isPC && _immobileMs > 1500)
                    || _queuesIdle;

        e._immobileMs = _immobileMs;
        e._queuesIdle = _queuesIdle;
        e._readyToDescend = _readyToDescend;
    }

    /**
     * Taille des points à l'arrêt, droit de raffiner, saturation GPU et
     * décimation des nuages.
     */
    _prerequis(v, now, k, e) {
        const { IMMOBILE_SPEED, STABILIZATION_DELAY, REFINE_COOLDOWN } = k;
        const { isPC, inHighHold, _tilesSettled, _queuesIdle, _immobileMs } = e;

                // ⚠️⚠️ LA TAILLE DES POINTS SE RÈGLE SUR CE QUI EST AFFICHÉ,
                // ET SEULEMENT À L'ARRÊT.
                //
                // La densité d'un relevé n'est pas la même partout : mesuré
                // sur « Arbanats », l'espacement des points affichés vaut
                // 0,072 m depuis l'extérieur et 0,018 m depuis la nef, un
                // facteur QUATRE. Une taille calibrée une fois à la
                // révélation est donc quatre fois trop grosse dès qu'on
                // entre.
                //
                // ⚠️ LES DEUX CONDITIONS SONT NÉCESSAIRES. L'immobilité,
                // parce qu'une révision continue ferait
                // respirer le modèle pendant les
                // gestes, 103 % d'amplitude. Le silence des files, parce
                // qu'autrement on mesurerait le niveau de détail PRÉCÉDENT,
                // celui d'avant le déplacement.
                //
                // Le coût est négligeable et il est mesuré : l'espacement
                // d'une tuile étant une constante, il est mémorisé, et
                // l'agrégat sur 482 tuiles vaut 0,1 ms. L'amorçage du cache
                // est borné par un budget, dépensé à l'arrêt , une image à
                // 24 ms au lieu de 16 ne se voit pas quand rien ne bouge.
                if (isPC && _queuesIdle && _immobileMs > 600) {
                    v.pointCloudManager?.ajusterTailleAuFrustum?.();
                }

                // Fix 5 — délai de stabilisation nul si la caméra est vraiment immobile.
                // STABILIZATION_DELAY a du sens pendant la décélération (éviter de charger
                // des tuiles pour une vue qui va encore changer). Quand moveSpeed est déjà
                // sous IMMOBILE_SPEED/2, la caméra est à l'arrêt complet : attendre est inutile.
                const _effStabilDelay = this.moveSpeed < IMMOBILE_SPEED * 0.5
                    ? 0 : STABILIZATION_DELAY;

                const canRefine =
                    !inHighHold &&
                    (now - (this._lastHighSpeed || 0)) > REFINE_COOLDOWN &&
                    (!this._pendingFineStart || (now - this._pendingFineStart) > _effStabilDelay);
                // Fix GPU : geler la descente si le GPU est saturé (FPS < seuil ET tuiles
                // chargées). On ne monte pas errorTarget (invariant immobile), on gèle.
                // Sur bon GPU : FPS ne descend jamais sous le seuil → descente libre.
                // Sur PC faible : la descente s'arrête au palier où le GPU peut encore rendre.
                const _gpuSaturated = _tilesSettled
                    && v._avgFps != null
                    && v._avgFps < (this.fpsLow ?? 15);

                // Budget d'affichage des nuages (, inspiré de giro3D).
                // Le gel ci-dessus est une soupape passive : il arrête de raffiner
                // mais ne rend pas la frame courante moins chère. La décimation, elle,
                // baisse le coût immédiatement, sans réseau ni déchargement, donc le
                // FPS remonte et le gel se relâche de lui-même.
                // Paliers en puissances de deux (1, 2, 4) : au pire un quart des points
                // affichés, jamais moins. Hystérésis par la bande fpsLow/fpsHigh déjà
                // présente dans _autoSSE, ce qui évite le va-et-vient.
                // Le garde de validité vit dans TegulaPointCloudManager.setDecimation :
                // si l'ordre du buffer n'est pas brassé (nuages py3dtiles), la demande
                // est ignorée et le niveau reste à 1.
                //
                // NE PAS conditionner sur _tilesSettled : il exige loadProgress ≥ 0.99,
                // que les nuages n'atteignent JAMAIS (cache LRU additif — c'est le même
                // piège que la porte de descente contourne plus haut par _immobileMs).
                // La condition juste est _queuesIdle : aucun téléchargement, décodage ni
                // processNode en vol, donc le coût de la frame est du rendu pur et une
                // chute de FPS est bien imputable au GPU, pas à un pic de parsing.
                // Interrupteur de secours, symétrique de celui de la porte :
                //   window.__tegulaDecimation = false   -> régulation neutralisée
                if (isPC && v.pointCloudManager
                    && (typeof window === 'undefined' || window.__tegulaDecimation !== false)) {
                    const _decMax  = DECIMATION_MAX;
                    const _fpsBas  = this.fpsLow  ?? 15;
                    const _fpsHaut = this.fpsHigh ?? 30;
                    const _dec     = v.pointCloudManager.decimation ?? 1;
                    if (_queuesIdle && v._avgFps != null) {
                        if (v._avgFps < _fpsBas && _dec < _decMax) {
                            v.pointCloudManager.setDecimation(_dec * 2);
                        } else if (v._avgFps > _fpsHaut && _dec > 1) {
                            v.pointCloudManager.setDecimation(_dec / 2);
                        }
                    }
                }

        e.canRefine = canRefine;
        e._gpuSaturated = _gpuSaturated;
    }

    /**
     * Descente à rétroaction fermée : le débit réel gouverne le raffinement.
     */
    _descendre(v, k, e) {
        const { FINE_START_SPEED } = k;
        const { current, targetLow, canRefine, _readyToDescend, _gpuSaturated } = e;
        let next = e.next;

                if (canRefine && this.moveSpeed < FINE_START_SPEED && _readyToDescend && !_gpuSaturated) {
                    // ── Descente à rétroaction fermée ───────────────────────────────
                    // Principe : on cible ~70% d'occupation des files de téléchargement.
                    // Si les files sont sous le seuil → grand pas (bande passante disponible).
                    // Si les files atteignent le seuil → on s'arrête et on attend.
                    // Le débit réseau réel gouverne ainsi la vitesse de raffinement,
                    // sans jamais saturer la bande passante ni rester inutilement lent.

                    const _dlMax = lireMaxJobs(v.tilesRenderer.downloadQueue)    || 18;
                    const _psMax = lireMaxJobs(v.tilesRenderer.parseQueue)       || 8;
                    const _prMax = lireMaxJobs(v.tilesRenderer.processNodeQueue) || 6;
                    // Fix 2 — numJobs (actifs + en attente) plutôt que numActiveJobs (actifs seuls) :
                    // des tuiles déjà schedulées mais pas encore démarrées représentent une charge
                    // réelle sur la bande passante et ne doivent pas être ignorées dans le headroom.
                    const _dlJ   = enAttente(v.tilesRenderer.downloadQueue);
                    const _psJ   = enAttente(v.tilesRenderer.parseQueue);
                    const _prJ   = enAttente(v.tilesRenderer.processNodeQueue);

                    // Goulot d'étranglement = file la plus chargée
                    const maxLoad = Math.max(_dlJ / _dlMax, _psJ / _psMax, _prJ / _prMax);

                    // Marge disponible [0,1] : 1 = files vides, 0 = seuil atteint
                    const TARGET_LOAD = CHARGE_CIBLE_FILES;
                    const headroom = THREE.MathUtils.clamp(
                        (TARGET_LOAD - maxLoad) / TARGET_LOAD, 0.0, 1.0
                    );

                    if (headroom > 0) {
                        // Facteur immobilité caméra [0,1], courbe √
                        const speedFactor = Math.sqrt(
                            THREE.MathUtils.clamp(1.0 - this.moveSpeed / FINE_START_SPEED, 0.0, 1.0)
                        );
                        // Pas [1, 10] u/tick ≈ [4, 40] u/s — borné bas pour ne jamais stagner
                        const step = 1.0 + 9.0 * speedFactor * headroom;
                        next = Math.max(targetLow, current - step);
                    }
                }

        e.next = next;
    }

    /**
     * Soupape de montée sur les FPS, puis pose de `errorTarget`.
     * Invariant : caméra immobile → `errorTarget` ne peut que descendre.
     */
    _soupapeFps(v, k, e) {
        const { IMMOBILE_SPEED } = k;
        const { isPC, current, targetHigh, targetLow, _tilesSettled } = e;
        let next = e.next;

                // Montée basée sur FPS : soupape d'urgence, caméra en mouvement uniquement.
                // Exclue quand immobile : une chute de FPS due au parsing des nouvelles tuiles
                // est normale pendant la descente et ne doit jamais l'annuler.
                //
                // ⚠️⚠️ TROISIÈME CHEMIN DE MONTÉE, ET IL N'AVAIT AUCUNE GARDE.
                // Ni `_ascentBlocked`, ni `isPC` , et il exige `_tilesSettled`,
                // c'est-à-dire EXACTEMENT l'état que la garde anti-dégradation
                // prétend protéger. Fermé pour les maillages, en
                // même temps que la branche rotation : le laisser ouvert aurait
                // laissé subsister le même symptôme sous une forme plus rare.
                const _fpsLow = this.fpsLow ?? 15;
                if ((isPC || _MONTEE_MAILLAGE)
                        && v._avgFps != null && v._avgFps < _fpsLow && current < targetHigh
                        && _tilesSettled && this.moveSpeed >= IMMOBILE_SPEED) {
                    const fpsDeficit = THREE.MathUtils.clamp((_fpsLow - v._avgFps) / _fpsLow, 0, 1);
                    next = current + fpsDeficit * 1.5;
                }

                // Invariant : caméra immobile → errorTarget ne peut que descendre.
                // Protège contre tout chemin résiduel qui tenterait une montée.
                const _clamped = THREE.MathUtils.clamp(next, targetLow, targetHigh);
                v.tilesRenderer.errorTarget = this.moveSpeed < IMMOBILE_SPEED
                    ? Math.min(current, _clamped)
                    : _clamped;
    }

    /**
     * Régulation en navigation : cadrage, vitesse, vue, prérequis, descente, soupape.
     */
    _regulerNavigation(v, now, boucle, k) {
        const e = this._cadrer(v);
        this._selonVitesse(v, now, k, e);
        this._etatVue(v, now, boucle, k, e);
        this._prerequis(v, now, k, e);
        this._descendre(v, k, e);
        this._soupapeFps(v, k, e);
    }

    /**
     * Descente lente de `errorTarget` sur un très grand modèle immobile et chargé.
     */
    _ajusterTailleDynamique(v) {
        if ((this.sizeFactor ?? 1) > 2.0) {
            const etMin = this.min ?? 12;
            const etCur = v.tilesRenderer.errorTarget ?? etMin;
            if (this.moveSpeed < 1.0 && (v.tilesRenderer.loadProgress ?? 0) > 0.98) {
                v.tilesRenderer.errorTarget = Math.max(etMin, etCur - 0.02);
            }
        }
    }

    /**
     * Bandeau de debug (uniquement si `params.debug`).
     */
    _hud(v, now, boucle, k) {
        const { FINE_START_SPEED } = k;
                // ── HUD Debug (uniquement si params.debug === true) ──
                if (v.params?.debug) {
                    const hudLP = v.isLoading
                        ? computeLoadingProgress(v)
                        : (v.tilesRenderer.loadProgress ?? 0);
                    const currentET = v.tilesRenderer.errorTarget ?? 0;
                    const pctPub = Math.round(hudLP * 100);
                    const etMin = this.min ?? 12;
                    const etAtMin = currentET <= (etMin + 1e-3);
                    const fullyDone = etAtMin && pctPub >= 100;
                    const MOVING = this.moveSpeed >= (FINE_START_SPEED || 10);

                    let color = "#e0d1b4ff";
                    if (MOVING) color = "#eeb4b4ff";
                    else if (!fullyDone) color = "#b6f3cdff";

                    const refinementStatus = MOVING ? "Caméra en mouvement…" : !fullyDone ? "Optimisation du rendu…" : "Chargement complet";
                    v._debugLabel.style.color = color;

                    const { downloading, parsing, visible } = boucle.getTileStats();
                    const potentialVisible = v._cachedPotentialVisible ?? boucle.getPotentialVisibleTiles();

                    const prevET = v._lastErrorTarget == null ? currentET : v._lastErrorTarget;
                    const dtET = now - (v._lastETUpdateTime || now);
                    v._lastETUpdateTime = now;
                    const errorDropRate = dtET > 0 ? ((prevET - currentET) / (dtET / 1000)) : 0;
                    v._lastErrorTarget = currentET;

                    const fpsDisplay = Math.min(v._avgFps, 40).toFixed(1);
                    // Décimation affichée seulement pour les nuages, et seulement si
                    // elle mord : sur un GPU confortable elle reste à 1 en permanence.
                    const decim = v.ModelType === 'pointCloud'
                        ? ` | Décimation:1/${v.pointCloudManager?.decimation ?? 1}` : '';
                    // Frames évitées par la porte de rendu à la demande : c'est la
                    // seule façon d'observer ce que ce chantier économise.
                    const _fd = v._framesDrawn ?? 0, _fs = v._framesSkipped ?? 0;
                    const evitees = (_fd + _fs) > 0
                        ? ` | Évitées:${_fs} (${Math.round(100 * _fs / (_fd + _fs))} %)` : '';
                    v._debugLabel.textContent =
                        `fps::${fpsDisplay}| ${refinementStatus} | mv:${this.moveSpeed.toFixed(2)} | ` +
                        `errT:${currentET.toFixed(1)} (${errorDropRate.toFixed(2)}/s) | ${pctPub}% | ` +
                        `Frustum:${potentialVisible} | Téléchargement:${downloading} | Décodage:${parsing} | ` +
                        `Tuiles visibles:${visible} | scaleFactor:${(this.sizeFactor ?? 1).toFixed(2)}${decim}${evitees}`;
                }
    }
}
