/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * ============================================================================
 *  LoaderScreen.js , écran de chargement du moteur Tegula3D
 *  Tegula , (c) 2025
 * ============================================================================
 *
 *  Rôle :
 *  ------
 *   - Logo animé, texte d'état et barre de progression pendant l'initialisation
 *     du moteur et le chargement du modèle.
 *   - Une scène et une caméra orthographique dédiées, pour ne pas interférer
 *     avec la scène principale ; le renderer est celui du viewer.
 *   - Retrait du logo quand le modèle remplace l'écran de chargement.
 *
 *  Dépendances :
 *  -------------
 *   - Three.js (Scene, OrthographicCamera, Sprite, etc.)
 *   - ui/LogoAnime (logo animé, calques HTML posés sur le canevas)
 *   - shared/Utils, shared/brandColors, shared/PoliceMarque, shared/Traduction
 *
 *  Pièges :
 *  --------
 *   ⚠️ `tick()` ne dessine pas : c'est la boucle de rendu du viewer qui rend la
 *   scène de cet écran.
 *
 *  Auteur :
 *   Olivier Bigot , Tegula
 *
 *  Licence : Mozilla Public License 2.0 (MPL-2.0), voir le fichier LICENSE.
 * ============================================================================
 */

import * as THREE from "three";
import { LogoAnime } from '../ui/LogoAnime.js';
import { computeLoadingProgress } from '../shared/Utils.js';
import { brandColor } from '../shared/brandColors.js';
import { chargerPoliceMarque, policeCanevas } from '../shared/PoliceMarque.js';

import { t } from '../shared/Traduction.js';


/** Clé du support du texte de chargement rangé sur un moteur de rendu gardé. */
const CLE_TEXTE_DU_MOTEUR = '__tegulaTexteChargement';

/** Canevas, contexte et texture du texte de chargement (1024 × 128). */
function creerSupportDuTexte() {
    const canvas = document.createElement("canvas");
    canvas.width = 1024;
    canvas.height = 128;
    const ctx = canvas.getContext("2d");
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    return { canvas, ctx, texture: new THREE.CanvasTexture(canvas) };
}

/**
 * Support du texte de chargement : celui du moteur de rendu s'il est gardé d'un
 * modèle à l'autre, sinon un support propre à cet écran.
 *
 * ⚠️ POURQUOI LE PARTAGER : sous le moteur unifié, la passe d'ombre d'un modèle
 * peut garder, dans l'état de rendu que three.js met en cache sur le moteur de
 * rendu, un nœud qui désigne cette texture après sa libération ; elle est alors
 * recréée sur la carte graphique. Une texture neuve par écran de chargement en
 * laissait une de plus à chaque modèle (mesuré : +1 par ouverture d'un objet
 * isolé). Partagée, c'est toujours la même : rien ne s'accumule.
 *
 * @param {object} viewer    le viewer `Tegula3D` (porte `params`)
 * @param {object} renderer  le moteur de rendu
 * @returns {{canvas: HTMLCanvasElement, ctx: CanvasRenderingContext2D,
 *            texture: THREE.CanvasTexture, partage: boolean}}
 */
function supportDuTexte(viewer, renderer) {
    if (!viewer?.params?.moteurRenduPartage || !renderer) {
        return { ...creerSupportDuTexte(), partage: false };
    }
    return { ...(renderer[CLE_TEXTE_DU_MOTEUR] ??= creerSupportDuTexte()), partage: true };
}

/**
 * Libère le support du texte de chargement rangé sur un moteur de rendu gardé.
 * Appelée par la façade juste avant de libérer ce moteur de rendu.
 *
 * @param {object} renderer  moteur de rendu gardé
 */
export function libererLeTexteDuMoteur(renderer) {
    const support = renderer?.[CLE_TEXTE_DU_MOTEUR];
    if (!support) return;
    support.texture.dispose();
    delete renderer[CLE_TEXTE_DU_MOTEUR];
}

export class TegulaLoaderScreen {

    /**
     * @param {THREE.WebGLRenderer} renderer  moteur partagé avec le viewer
     * @param {HTMLElement} conteneur  bloc du viewer, où se pose le logo animé
     */
    constructor(renderer, conteneur) {

        this.renderer = renderer;
        this.conteneur = conteneur;

        /** @type {THREE.Scene} */
        this.scene = new THREE.Scene();

        /** @type {THREE.OrthographicCamera|null} */
        this.camera = null;
        // Alias de `camera`, lu par `Tegula3D.initLogoScene`.
        this._camera = null;

        /** @type {THREE.Sprite|null} */
        this.loadingText = null;

        this._frustumSize = 15;

        // Canvas texte (lazy)
        this._textCanvas = null;
        this._textCtx = null;
        this._textTexture = null;
        this._textSprite = null;

        // Logo animé, posé par init()
        this._logoAnime = null;

        // Statut / messages
        this._lastMsg = null;
        this._loaderStatusEl = null;
        this._loaderFadeTimeout = null;

        // Tick / perf internes
        this._lastRenderTime = 0;
        this._minInterval = 1000 / 30; // 30 FPS internes pour le loader
        this._smoothedDt = 0;

        // Progression / stats
        this._gpuLoadStats = null;
        this._lpPrev = 0;
        this._refinePassIdx = 0;
        this._lastRefineAt = 0;
        this._lastMsgTime = 0;
        this._bootStart = performance.now();
        this._lastMsgUpdate = 0;

        // État de l'écran
        this._cameraReady = false;
        this._disposed = false;

        this._barBgSprite = null;
        this._barFillSprite = null;
        this._barWidth = 10;
        this._barHeight = 0.35;
    }

    // =========================================================================
    // INIT
    // =========================================================================

    /**
     * Initialise l’écran de chargement : caméra, texte, barre et logo
     */
    init(width, height) {

        this._initT = performance.now();
        if (this._loaderStartT == null) this._loaderStartT = this._initT;

        // Caméra ortho robuste (anti-pop)
        const aspect = Math.max(1e-6, width / Math.max(1, height));
        const s = this._frustumSize;

        const cam = new THREE.OrthographicCamera(
            -s * aspect,
            +s * aspect,
            +s,
            -s,
            0.01,
            100
        );

        cam.position.set(0, 0, 10);
        cam.lookAt(0, 0, 0);
        this.scene.add(cam);

        this.camera = cam;
        this._camera = cam;
        this._cameraReady = true;

        // Fond transparent
        this.scene.background = null;

        // Texte de chargement
        this.loadingText = this.createTextSprite(t("chargement.moteur3d"), "#ffffff");
        this.loadingText.position.set(0, -s * 0.40, 1);
        this.scene.add(this.loadingText);

        // Barre de progression
        const bar = this.createProgressBar();
        this.scene.add(bar);

        // Précompilation (évite le hic de 1ère frame)
        requestAnimationFrame(() => this._precompiler(cam));

        // Logo animé : il vit dans la page, par-dessus le canevas. La coque l'a
        // en général déjà posé à l'ouverture de la fenêtre.
        this._logoAnime = LogoAnime.pour(this.conteneur);
    }

    // =========================================================================
    // REDIMENSIONNEMENT
    // =========================================================================

    resize(width, height) {
        if (!this._camera) return;

        const aspect = Math.max(1e-6, width / Math.max(1, height));
        const s = this._frustumSize;

        this._camera.left = -s * aspect;
        this._camera.right = s * aspect;
        this._camera.top = s;
        this._camera.bottom = -s;
        this._camera.updateProjectionMatrix();

        if (this.loadingText) {
            const baseHeight = 2.5;
            const canvasAspect = this._textCanvas ? (this._textCanvas.width / this._textCanvas.height) : 8;
            this.loadingText.scale.set(baseHeight * canvasAspect, baseHeight, 1);
        }
    }

    // =========================================================================
    // TEXTE SPRITE
    // =========================================================================

    createTextSprite(message, color = "#ffffff") {

        // Création lazy d’un canvas fixe (pas de realloc GPU)
        if (!this._textCanvas) {
            const support = supportDuTexte(this.parent, this.renderer);
            this._textePartage = support.partage;
            this._textCanvas = support.canvas;
            this._textCtx = support.ctx;
            this._textTexture = support.texture;
            this._textTexture.needsUpdate = true;

            const material = new THREE.SpriteMaterial({
                map: this._textTexture,
                transparent: true
            });

            this._textSprite = new THREE.Sprite(material);
            // échelle visuelle cohérente
            this._textSprite.scale.set(1024 / 50, 128 / 50, 1);
        }

        // Rendu du texte dans le même canvas (pas de nouveau sprite)
        const ctx = this._textCtx;
        ctx.clearRect(0, 0, this._textCanvas.width, this._textCanvas.height);
        ctx.fillStyle = color;
        ctx.font = policeCanevas(300, 35);
        ctx.fillText(message, this._textCanvas.width / 2, this._textCanvas.height / 2);

        this._textTexture.needsUpdate = true;
        return this._textSprite;
    }

    updateLoadingText(msg) {
        if (!this.scene) return;

        try {
            if (!this.loadingText) {
                this.loadingText = this.createTextSprite(msg, "#ffffff");
                this.loadingText.position.set(0, -this._frustumSize * 0.4, 1);
                this.scene.add(this.loadingText);
            } else {
                // on redessine toujours le texte, même si identique → anti-clignotement
                this.createTextSprite(msg, "#ffffff");
            }
        } catch (e) {
            console.warn("⚠ updateLoadingText ignoré :", e);
        }
    }

    // =========================================================================
    // MESSAGES HTML (sous le logo)
    // =========================================================================

    showLoaderMessage(message) {

        if (!this._loaderStatusEl) {
            const el = document.createElement('div');
            el.style.position = 'absolute';
            el.style.bottom = '7%';
            el.style.left = '50%';
            el.style.transform = 'translateX(-50%)';
            el.style.color = '#ccc';
            el.style.fontSize = '1.15em';
            el.style.fontFamily = 'sans-serif';
            el.style.textShadow = '0 2px 3px rgba(0,0,0,0.35)';
            el.style.transition = 'opacity 0.5s ease';
            el.style.opacity = '0';
            document.body.appendChild(el);
            this._loaderStatusEl = el;
        }

        this._loaderStatusEl.textContent = message;
        this._loaderStatusEl.style.opacity = '1';

        clearTimeout(this._loaderFadeTimeout);
        this._loaderFadeTimeout = setTimeout(() => {
            if (this._loaderStatusEl) {
                this._loaderStatusEl.style.opacity = '0';
            }
        }, 2500);
    }

    createProgressBar() {
        if (this._progressFill) return this._progressFill;

        const fullWidth = 8;
        const height = 0.32;
        const radius = 0.10;

        // ============================================================
        // CADRE , Rounded rectangle pur (via Shape)
        // ============================================================
        const shape = new THREE.Shape();

        const w = fullWidth;
        const h = height;
        const r = radius;

        shape.moveTo(-w / 2 + r, -h / 2);
        shape.lineTo(w / 2 - r, -h / 2);
        shape.quadraticCurveTo(w / 2, -h / 2, w / 2, -h / 2 + r);

        shape.lineTo(w / 2, h / 2 - r);
        shape.quadraticCurveTo(w / 2, h / 2, w / 2 - r, h / 2);

        shape.lineTo(-w / 2 + r, h / 2);
        shape.quadraticCurveTo(-w / 2, h / 2, -w / 2, h / 2 - r);

        shape.lineTo(-w / 2, -h / 2 + r);
        shape.quadraticCurveTo(-w / 2, -h / 2, -w / 2 + r, -h / 2);

        const frameGeom = new THREE.ShapeGeometry(shape);

        const frameMat = new THREE.MeshBasicMaterial({
            color: 0xffffff,
            transparent: true,
            opacity: 0.90
        });

        const frame = new THREE.Mesh(frameGeom, frameMat);
        frame.position.set(0, -this._frustumSize * 0.48, 1.0);
        this._progressFrame = frame;
        this.scene.add(frame);

        // ============================================================
        // BARRE DE REMPLISSAGE , ancrée à gauche
        // ============================================================

        // Largeur interne (légèrement plus petite que le cadre)
        const fillW = fullWidth - 0.20;
        const fillH = height - 0.18;

        const fillGeom = new THREE.PlaneGeometry(fillW, fillH);
        // pivot à gauche
        fillGeom.translate(fillW / 2, 0, 0);

        // Couleurs de marque résolues UNE fois (la boucle de progression les
        // réutilise sans re-sonder le CSS). L'hex en second argument sert de repli.
        const white = new THREE.Color(0xffffff);
        this._colFill     = brandColor('--comp', 0xD96A38);                                        // cuivre : en cours
        this._colGlow     = new THREE.Color(brandColor('--comp', 0xD96A38)).lerp(white, 0.30);     // halo clair
        // Fin de chargement : cuivre plus clair et lumineux. Il reste visible sur la
        // piste blanche (un remplissage blanc s'y confondrait) et s'accorde au logo.
        this._colDone     = new THREE.Color(0xF4915A);
        this._colDoneGlow = new THREE.Color(0xF4915A).lerp(white, 0.45);

        const fillMat = new THREE.MeshBasicMaterial({
            color: this._colFill,   // cuivre (brique) pendant le chargement
            transparent: true,
            opacity: 1.0
        });

        const fill = new THREE.Mesh(fillGeom, fillMat);
        fill.position.set(
            -fullWidth / 2 + 0.10,
            -this._frustumSize * 0.48,
            1.01
        );
        fill.scale.set(0.0, 1, 1); // commence vide
        this._progressFill = fill;
        this.scene.add(fill);

        // ============================================================
        // GLOW (bloom fake) , même pivot que la barre
        // ============================================================
        const glowGeom = new THREE.PlaneGeometry(fillW * 1.05, fillH * 1.8);
        glowGeom.translate((fillW * 1.05) / 2, 0, 0); // même pivot (gauche)

        const glowMat = new THREE.MeshBasicMaterial({
            color: this._colGlow,   // cuivre clair, plus lumineux à 100 %
            transparent: true,
            opacity: 0.75,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
        });


        const glow = new THREE.Mesh(glowGeom, glowMat);
        glow.position.set(
            -fullWidth / 2 + 0.10,
            -this._frustumSize * 0.48,
            1.0 // légèrement derrière le fill (fill est à 1.01)
        );
        glow.scale.set(0.0, 1, 1); // suit la barre
        this._progressGlow = glow;
        this.scene.add(glow);

        return fill;
    }


    updateProgressBar(pct, hidden = false) {
        if (!this._progressFill || !this._progressFrame) return;

        const glow = this._progressGlow;

        if (hidden) {
            this._progressFill.visible = false;
            this._progressFrame.visible = false;
            if (glow) glow.visible = false;
            return;
        }

        this._progressFill.visible = true;
        this._progressFrame.visible = true;
        if (glow) glow.visible = true;

        const v = Math.max(0, Math.min(1, pct / 100));

        // Mise à l'échelle uniquement vers la droite (pivot = bord gauche)
        this._progressFill.scale.x = v;

        if (glow) {
            const v = Math.max(0, Math.min(1, pct / 100));

            // Empêche le débordement à droite, surtout à 100%
            const glowV = (pct >= 100) ? v * 0.94 : v * 0.98;
            this._progressGlow.scale.x = glowV;
        }

        // Couleur dynamique : cuivre pendant le chargement, cuivre clair à 100 %.
        if (pct >= 100) {
            this._progressFill.material.color.set(this._colDone);
            this._progressGlow.material.color.set(this._colDoneGlow);
        } else {
            this._progressFill.material.color.set(this._colFill);
            this._progressGlow.material.color.set(this._colGlow);
        }
    }



    hideProgressBar() {
        if (this._barBgSprite) {
            this.scene.remove(this._barBgSprite);
            this._barBgSprite.material.dispose();
            this._barBgSprite = null;
        }
        if (this._barFillSprite) {
            this.scene.remove(this._barFillSprite);
            this._barFillSprite.material.dispose();
            this._barFillSprite = null;
        }
    }

    // =========================================================================
    // LOGIQUE DE MESSAGE "RÉALISTE" (réutilise le TilesRenderer du parent)
    // =========================================================================

    updateRealisticMessage() {
        const now = performance.now();
        const tr = this.parent?.tilesRenderer;
        if (!tr) return;

        this._bootStart ||= now;

        let msg;
        const timeSinceBoot = now - this._bootStart;

        if (timeSinceBoot < 600) {
            msg = t("chargement.moteur");
        } else {
            // Valeur lissée affichée, pour que le texte suive exactement la barre.
            const normLp = this._displayedLp ?? computeLoadingProgress(this.parent);
            const pct2 = Math.floor(normLp * 100);

            // Vitesse de progression (pour l'animation du glow)
            const prevAnimLp = this._lpAnimPrev ?? normLp;
            const lpDelta = Math.max(0, normLp - prevAnimLp);
            this._lpAnimPrev = normLp;
            const instantSpeed = lpDelta * 60;
            if (this._loadSpeedNorm == null) {
                this._loadSpeedNorm = THREE.MathUtils.clamp(instantSpeed, 0, 1);
            } else {
                this._loadSpeedNorm = THREE.MathUtils.clamp(
                    this._loadSpeedNorm * 0.8 + instantSpeed * 0.2, 0, 1
                );
            }

            msg = t("chargement.modele", { pct: pct2 });
        }

        // Anti-flicker (canvas redraw throttle)
        const MIN_MSG_INTERVAL = 700;
        const nowMsgElapsed = now - (this._lastMsgTime || 0);
        if (msg === this._lastMsg && nowMsgElapsed < MIN_MSG_INTERVAL) return;

        this._lastMsg = msg;
        this._lastMsgTime = now;
        this.updateLoadingText(msg);
    }

    // =========================================================================
    // TICK (appelé depuis Tegula3D.renderLoop())
    // =========================================================================

    /** Mesure d'activité GPU (approximation de la charge), de 0 à 1. */
    _mesurerActiviteGpu(now) {
        let gpuBusy = 0;
        if (this.renderer?.info) {
            const gi = this.renderer.info;
            this._gpuLoadStats ||= {
                lastTex: gi.memory.textures,
                lastGeo: gi.memory.geometries,
                lastCalls: gi.render.calls,
                lastTime: now
            };

            const deltaTex = Math.abs(gi.memory.textures - this._gpuLoadStats.lastTex);
            const deltaGeo = Math.abs(gi.memory.geometries - this._gpuLoadStats.lastGeo);
            const deltaCalls = Math.abs(gi.render.calls - this._gpuLoadStats.lastCalls);
            const dtGPU = now - this._gpuLoadStats.lastTime || 1;

            gpuBusy = Math.min(
                1.0,
                (deltaTex * 0.5 + deltaGeo * 0.5 + deltaCalls / 300) * (100 / dtGPU)
            );

            this._gpuLoadStats = {
                lastTex: gi.memory.textures,
                lastGeo: gi.memory.geometries,
                lastCalls: gi.render.calls,
                lastTime: now
            };
        }
        return gpuBusy;
    }

    /** Détecte la phase 2 puis fait avancer la barre (lissée, avec dérive vers le plafond). */
    _avancerLaBarre(now) {
        // La phase 2 se détecte au rythme du tick (33 ms) : la base est relevée
        // dès 600 ms, pour que la barre parte de 0 % au premier tick visible.
        const timeSinceBoot = now - (this._bootStart || now);
        if (!this._phase2Started && timeSinceBoot >= 600 && this.parent) {
            this._phase2Started = true;
            this.parent._loadProgressBase   = this.parent._tilesLoadEndCount || 0;
            this.parent._loadProgressBaseLp = this.parent.tilesRenderer?.loadProgress ?? 0;
            this.parent._loadProgressHigh   = 0;
            this._displayedLp = 0;
        }

        // Barre mise à jour à chaque tick : lissage et dérive vers le plafond.
        if (this._phase2Started) {
            const targetLp = computeLoadingProgress(this.parent);
            if (targetLp >= 1.0) {
                // 100 % immédiatement quand l'image finale est déclenchée.
                this._displayedLp = 1.0;
            } else {
                const displayed = this._displayedLp ?? 0;
                const DRIFT_CEIL = 0.95;

                // Interpolation vers la cible calculée (rapide sur un petit modèle).
                const lerpStep = (targetLp - displayed) * 0.12;

                // Dérive continue vers DRIFT_CEIL pendant toute la phase 2.
                // ⚠️ Jamais conditionnée à l'activité des files : elles tombent à
                // zéro entre deux vagues, et la barre se figerait.
                const driftStep = displayed < DRIFT_CEIL
                    ? (DRIFT_CEIL - displayed) * 0.003
                    : 0;

                // On avance du plus grand des deux pas, sans jamais reculer, avec
                // DRIFT_CEIL pour plafond tant que la cible ne l'a pas dépassé.
                const step = Math.max(0, lerpStep, driftStep);
                const cap  = Math.max(DRIFT_CEIL, targetLp);
                this._displayedLp = Math.min(cap, displayed + step);
            }
            const pct = Math.floor(this._displayedLp * 100);
            if (pct > 2) this.updateProgressBar(pct, false);
            else this.updateProgressBar(0, true);
        } else {
            this.updateProgressBar(0, true);
        }
    }

    tick(now) {
        if (this._disposed) return;

        // Limitation du framerate interne du loader (30 FPS)
        const minInterval = this._minInterval || (1000 / 30);
        const elapsed = now - (this._lastRenderTime || 0);
        if (elapsed < minInterval) return;
        this._lastRenderTime = now;

        const dt = Math.min(0.1, elapsed / 1000);
        this._smoothedDt = this._smoothedDt
            ? (this._smoothedDt * 0.9 + dt * 0.1)
            : dt;

        const gpuBusy = this._mesurerActiviteGpu(now);

        // ---- Glow / "bloom" de la barre synchronisé sur la vitesse de chargement ----
        if (this._progressGlow && this._progressGlow.visible) {
            const speed = this._loadSpeedNorm ?? 0;

            // quand ça charge vite → plus de pulsation, un peu plus rapide
            const baseOpacity = 0.16;
            const extraOpacity = 0.30 * speed;
            const t = now * 0.001 * (0.6 + 1.6 * speed); // Hz dépendant de la vitesse
            const pulse = 0.5 + 0.5 * Math.sin(t * Math.PI * 2);

            const targetOpacity = baseOpacity + extraOpacity * pulse;

            if (this._progressGlow.material) {
                this._progressGlow.material.opacity = targetOpacity;
            }

            // léger "breathing" vertical très doux
            this._progressGlow.scale.y = 0.6;
        }


        this._avancerLaBarre(now);

        // Redessin du texte bridé à part (coûteux : toutes les 150 à 300 ms)
        const UPDATE_INTERVAL = gpuBusy > 0.7 ? 300 : 150;
        if (!this._lastMsgUpdate || now - this._lastMsgUpdate > UPDATE_INTERVAL) {
            this._lastMsgUpdate = now;
            try {
                this.updateRealisticMessage();
            } catch (e) {
                console.warn("[Loader] updateRealisticMessage error:", e);
            }
        }

        // ⚠️ IMPORTANT :
        // Pas de render() ici.
        // C’est Tegula3D.renderLoop() qui appelle :
        //   this.renderer.render(this.loader.scene, this.loader._camera)
        // quand le logo est affiché.
    }

    /**
     * Précompile la scène du logo.
     *
     * ⚠️⚠️ APPELÉE DEPUIS UN `requestAnimationFrame`, donc possiblement APRÈS un
     * `dispose()` ou la destruction du viewer (fenêtre fermée ou modèle changé
     * aussitôt), alors que le renderer est libéré. Sous le moteur unifié
     * `compile` est un alias ASYNCHRONE de `compileAsync` : le `try/catch` ne
     * voit pas son rejet, d'où le `catch` posé sur la promesse. Le viewer est
     * testé aussi, sa destruction ne passant pas forcément par ce `dispose()`.
     */
    _precompiler(camera) {
        if (this._disposed || this.parent?._isDestroyed || !this.renderer) return;
        try {
            const r = this.renderer.compile?.(this.scene, camera);
            if (r && typeof r.catch === 'function') r.catch(() => {});
        } catch { }
    }

    /**
     * Efface le logo animé. Appelée dès que la scène du modèle remplace celle
     * du chargement, sans attendre la libération du reste.
     */
    retirerLogo() {
        this._logoAnime?.retirer();
        this._logoAnime = null;
    }

    // =========================================================================
    // DISPOSE
    // =========================================================================

    dispose() {
        this._disposed = true;

        this.retirerLogo();

        if (this.scene) {
            this.scene.traverse(obj => {
                if (obj.isMesh) {
                    obj.geometry?.dispose?.();
                    obj.material?.dispose?.();
                }
                // ⚠️ Sprite (texte, barre) : texture et matériau seulement. Sa
                // géométrie est PARTAGÉE par tous les sprites de l'application.
                if (obj.isSprite) {
                    if (!(this._textePartage && obj.material?.map === this._textTexture)) {
                        obj.material?.map?.dispose?.();
                    }
                    obj.material?.dispose?.();
                }
            });
            this.scene.clear();
        }
        // La texture du texte survit à `scene.clear()` si le sprite a déjà
        // quitté la scène. Canevas oublié aussi : un texte demandé après coup
        // reconstruit sprite et texture au lieu d'écrire dans une texture libérée.
        if (!this._textePartage) this._textTexture?.dispose?.();
        this._textTexture = null;
        this._textCanvas = null;

        this.loadingText = null;

        if (this._loaderStatusEl) {
            this._loaderStatusEl.remove();
            this._loaderStatusEl = null;
        }
    }
}
