/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * ============================================================================
 *  CielEnvironnement.js , LE CIEL DU MODÈLE COMME AMBIANCE
 *  Tegula , (c) 2026
 * ============================================================================
 *
 *  Le ciel de Preetham (celui qu'on voit, piloté par la date, l'heure, la
 *  turbidité et les nuages) est rendu une seconde fois dans une cubemap, que le
 *  moteur pré-filtre et applique à TOUS les matériaux comme éclairage indirect
 *  (`scene.environment`). Pour de la pierre rugueuse, c'est de l'éclairage
 *  DIFFUS qui compte , l'hémisphérique n'en sait que « haut » et « bas » ; le
 *  ciel cuit y ajoute le côté du soleil, l'horizon qui rougit, les nuages.
 *
 *  ⚠️⚠️ LE NIVEAU N'EST PAS CELUI DU CIEL, il reste celui que l'utilisateur a
 *     calé. La cubemap ne fournit que la RÉPARTITION et la COULEUR de la lumière :
 *     on la normalise pour que son éclairement sur une face tournée vers le haut
 *     égale celui de l'hémisphérique qu'elle remplace. Sans cela, le niveau
 *     dépendrait de la turbidité, des nuages et d'une heure qui, elle, assombrit
 *     déjà la scène par `facteurLumiereCiel` , on compterait deux fois.
 *
 *  ⚠️ ELLE REMPLACE UNE PART DE L'HÉMISPHÉRIQUE, jamais ne s'y ajoute : l'appelant
 *     (`lierAuCiel`) baisse l'hémisphérique de la même part. Les deux ensemble
 *     éclaireraient une fois et demie.
 *
 *  ⚠️ LE SOLEIL N'Y EST PAS : le disque est éteint dans la cubemap, la
 *     directionnelle le porte déjà, avec ses ombres.
 *
 *  ⚠️ LE CIEL EST RENDU DANS SON REPÈRE INTERNE (Y vers le haut), et la TEXTURE
 *     est tournée de 90° autour de X à la pose (`environmentRotation`). Le ciel
 *     de la scène, lui, est tourné par une greffe de shader qu'on n'a pas à
 *     reproduire ici.
 * ==========================================================================*/

import * as THREE from 'three';

const TAILLE = 64;             // pixels par face : l'ambiance diffuse n'en demande pas plus
const INTERVALLE_MS = 160;     // régénération, au plus
const ROT_X = Math.PI / 2;     // repère interne du ciel (Y haut) -> scène (Z haut)

const luminance = (c) => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;

export class CielEnvironnement {
    /**
     * @param {object} o
     * @param {THREE.Scene} o.scene              scène principale
     * @param {object} o.renderer                renderer (classique ou unifié)
     * @param {Function} o.ClasseCiel            `SkyMesh` ou `Sky`
     * @param {boolean} o.tsl                    vrai pour `SkyMesh`
     * @param {Function|null} o.CubeRT           `CubeRenderTarget` du moteur unifié, sinon null
     * @param {Function} o.lireCiel              () => {turbidity, rayleigh, mie, mieG, clouds, elevation, azimuth}
     */
    constructor({ scene, renderer, ClasseCiel, tsl, CubeRT, lireCiel }) {
        this.scene = scene;
        this.renderer = renderer;
        this.ClasseCiel = ClasseCiel;
        this.tsl = !!tsl;
        this.CubeRT = CubeRT;
        this.lireCiel = lireCiel;

        /** Choix de l'utilisateur. */
        this.actif = false;
        /** Part de l'ambiance prise au ciel : 0 = tout hémisphérique, 1 = tout ciel. */
        this.part = 0.7;
        /** L'environnement est-il réellement posé sur la scène ? (suspendu sans liaison au soleil) */
        this.pose = false;

        this._privee = null;
        this._rt = null;
        this._cam = null;
        this._sale = false;
        this._enCours = false;
        this._dernier = 0;
        this._params = null;          // { hemiBase, hemi }
        this._lcos = 0.5;             // éclairement du haut dans l'unité de la cubemap
        /** Part de la teinte de l'hémisphérique imposée au ciel : 0 = ciel physique (bleu), 1 = teinte de l'hémisphérique. */
        this.equilibre = 0.8;
        this._teinte = new THREE.Color(1, 1, 1);   // multiplicateur appliqué à la cubemap
        this._retournee = null;       // les rangées de la lecture sont-elles de haut en bas ?
        this.diag = { maj: 0, lcos: null, echelle: null, erreur: null };
    }

    // ------------------------------------------------------------------ pose

    /** Le ciel cuit est-il demandé ET possible ? */
    get disponible() { return !!this.ClasseCiel && !!this.renderer; }

    /**
     * Donne ou retire l'ambiance. Les valeurs de niveau viennent de `lierAuCiel`.
     *
     * @param {{hemiBase:number, hemi:THREE.HemisphereLight}} p
     */
    regler(p) {
        if (!this.actif || !this.disponible) return;
        this._params = p;
        this._sale = true;
    }

    /** Appelée quand quelque chose du ciel change (curseurs, heure). */
    invalider() { if (this.pose || this.actif) this._sale = true; }

    /** Retire l'environnement de la scène sans oublier le choix de l'utilisateur. */
    suspendre() {
        if (!this.pose) return;
        this.pose = false;
        if (this.scene.environment === this._rt?.texture) this.scene.environment = null;
        this.scene.environmentIntensity = 1;
        this.scene.environmentRotation.set(0, 0, 0);
    }

    /** Part de l'hémisphérique à retirer, 0 hors ambiance. */
    get partRetiree() { return this.actif && this.disponible ? this.part : 0; }

    // ------------------------------------------------------------ construction

    _construire() {
        if (this._privee) return true;
        try {
            const privee = new THREE.Scene();
            const ciel = new this.ClasseCiel();
            ciel.scale.setScalar(400);
            if (this.tsl) {
                // Repère interne : verticale = +Y. `upUniform` est notre ajout à la copie locale.
                ciel.upUniform?.value.set(0, 1, 0);
                ciel.showSunDisc.value = 0;
            } else {
                ciel.material.uniforms.showSunDisc.value = 0;
            }
            privee.add(ciel);

            // Le bas : un hémisphère opaque, sans quoi la moitié basse de la cubemap
            // serait un horizon clair répété vers le nadir.
            const sol = new THREE.Mesh(
                new THREE.SphereGeometry(100, 24, 12, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2),
                new THREE.MeshBasicMaterial({ color: 0x000000, side: THREE.BackSide }),
            );
            privee.add(sol);

            // Équilibre des blancs : une coque qui MULTIPLIE tout ce qu'on voit par une
            // teinte. Sans elle l'ambiance prend le bleu franc du ciel et teinte la pierre
            // en gris-bleu, alors que la texture porte déjà sa propre lumière.
            const coque = new THREE.Mesh(
                new THREE.SphereGeometry(150, 16, 8),
                new THREE.MeshBasicMaterial({
                    color: 0xffffff, side: THREE.BackSide, transparent: true,
                    blending: THREE.MultiplyBlending, depthWrite: false, depthTest: false,
                }),
            );
            coque.renderOrder = 10;
            privee.add(coque);

            const opts = { type: THREE.HalfFloatType, generateMipmaps: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter };
            this._rt = this.CubeRT ? new this.CubeRT(TAILLE, opts) : new THREE.WebGLCubeRenderTarget(TAILLE, opts);
            this._rt.texture.userData.tegulaCielEnv = true;
            this._cam = new THREE.CubeCamera(0.1, 2000, this._rt);
            this._privee = { scene: privee, ciel, sol, coque };
            return true;
        } catch (e) {
            this.diag.erreur = String(e);
            this._privee = null;
            return false;
        }
    }

    _copierCiel() {
        const { ciel } = this._privee;
        const c = this.lireCiel();
        const phi = THREE.MathUtils.degToRad(90 - c.elevation);
        const theta = THREE.MathUtils.degToRad(c.azimuth);
        if (this.tsl) {
            ciel.turbidity.value = c.turbidity; ciel.rayleigh.value = c.rayleigh;
            ciel.mieCoefficient.value = c.mieCoefficient; ciel.mieDirectionalG.value = c.mieDirectionalG;
            ciel.cloudCoverage.value = c.clouds; ciel.cloudDensity.value = c.clouds;
            // Repère interne Y-up : la verticale est Y, donc pas de permutation.
            ciel.sunPosition.value.setFromSphericalCoords(1, phi, theta).multiplyScalar(700000);
        } else {
            const u = ciel.material.uniforms;
            u.turbidity.value = c.turbidity; u.rayleigh.value = c.rayleigh;
            u.mieCoefficient.value = c.mieCoefficient; u.mieDirectionalG.value = c.mieDirectionalG;
            u.cloudCoverage.value = c.clouds; u.cloudDensity.value = c.clouds;
            u.sunPosition.value.setFromSphericalCoords(1, phi, theta).multiplyScalar(700000);
        }
    }

    // -------------------------------------------------------------------- tick

    /** À appeler une fois par image, AVANT le rendu principal. */
    tick(maintenant) {
        if (!this._sale || this._enCours || !this.actif || !this.disponible || !this._params) return;
        if (maintenant - this._dernier < INTERVALLE_MS) return;
        if (!this._construire()) { this._sale = false; return; }
        this._sale = false;
        this._dernier = maintenant;
        this._enCours = true;
        this._cuire().catch((e) => { this.diag.erreur = String(e); })
            .finally(() => { this._enCours = false; });
    }

    async _cuire() {
        const { sol, coque } = this._privee;
        const { hemiBase, hemi } = this._params;
        this._copierCiel();

        // Premier passage : sol NOIR, pour savoir dans quel sens la lecture rend
        // les rangées (WebGL de bas en haut, WebGPU selon le backend).
        const detection = this._retournee === null;
        const gSol = luminance(hemi.groundColor) / Math.max(luminance(hemi.color), 1e-6);
        sol.material.color.setScalar(detection ? 0 : gSol * this._lcos);
        const utilisee = this._teinte.clone();
        coque.material.color.copy(utilisee);

        this._cam.update(this.renderer, this._privee.scene);
        const m = await this._lire(detection);
        if (detection) { this._sale = true; this._dernier = 0; }
        if (!m) return;

        const Lm = 0.2126 * m.r + 0.7152 * m.g + 0.0722 * m.b;
        this._lcos = Lm;

        // Équilibre des blancs, calculé sur la lumière BRUTE (mesure / teinte utilisée).
        if (!detection) {
            const brut = { r: m.r / Math.max(utilisee.r, 1e-4), g: m.g / Math.max(utilisee.g, 1e-4), b: m.b / Math.max(utilisee.b, 1e-4) };
            const Lb = Math.max(0.2126 * brut.r + 0.7152 * brut.g + 0.0722 * brut.b, 1e-6);
            const Lh = Math.max(luminance(hemi.color), 1e-6);
            const k = this.equilibre;
            const cible = [hemi.color.r / Lh, hemi.color.g / Lh, hemi.color.b / Lh];
            const t = [brut.r, brut.g, brut.b].map((x, i) => Math.pow(cible[i] / Math.max(x / Lb, 1e-4), k));
            const Lt = 0.2126 * t[0] + 0.7152 * t[1] + 0.0722 * t[2];
            const nouvelle = new THREE.Color(t[0] / Lt, t[1] / Lt, t[2] / Lt);
            const ecart = Math.abs(nouvelle.r - utilisee.r) + Math.abs(nouvelle.g - utilisee.g) + Math.abs(nouvelle.b - utilisee.b);
            this._teinte.copy(nouvelle);
            if (ecart > 0.03) { this._sale = true; this._dernier = 0; }   // une passe de plus avec la bonne teinte
        }

        const cible = (hemiBase * this.part * luminance(hemi.color)) / Math.PI;
        const echelle = cible / Math.max(Lm, 1e-6);
        this.diag.maj++; this.diag.lcos = Lm; this.diag.echelle = echelle;
        this.diag.teinte = [utilisee.r, utilisee.g, utilisee.b].map((x) => +x.toFixed(3));

        const sc = this.scene;
        sc.environment = this._rt.texture;
        sc.environmentRotation.set(ROT_X, 0, 0);
        sc.environmentIntensity = echelle;
        this.pose = true;
        this.onChange?.();
    }

    /**
     * Éclairement cosinus-pondéré de l'hémisphère supérieur, dans l'unité de la
     * cubemap. Les quatre faces latérales ne comptent que leur moitié haute ; la
     * face du dessus compte entièrement.
     */
    async _lire(detection) {
        const r = this.renderer, rt = this._rt, n = TAILLE;
        const lis = async (face) => {
            // ⚠️ LE CLASSIQUE A AUSSI `readRenderTargetPixelsAsync`, avec une AUTRE
            //    signature (tampon, puis face) : on distingue par le moteur.
            if (this.CubeRT) return r.readRenderTargetPixelsAsync(rt, 0, 0, n, n, 0, face);
            const buf = new Uint16Array(n * n * 4);
            r.readRenderTargetPixels(rt, 0, 0, n, n, buf, face);
            return buf;
        };
        const demi = THREE.DataUtils.fromHalfFloat;
        const canal = (d, i) => (d instanceof Uint16Array ? demi(d[i]) : d[i]);
        const lum = (d, i) => 0.2126 * canal(d, i) + 0.7152 * canal(d, i + 1) + 0.0722 * canal(d, i + 2);

        let nr = 0, ng = 0, nb = 0, den = 0;
        const faces = [];
        for (let f = 0; f < 6; f++) faces.push(await lis(f));

        if (detection) {
            // Face +X : la moitié basse est le sol noir.
            const d = faces[0];
            let haut = 0, bas = 0;
            for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
                const l = lum(d, (j * n + i) * 4);
                if (j < n / 2) haut += l; else bas += l;
            }
            // Si la première moitié (rangées basses de la lecture) est la plus sombre,
            // la lecture va de bas en haut.
            this._retournee = haut < bas;       // vrai : la rangée 0 est le BAS
        }

        for (let f = 0; f < 6; f++) {
            if (f === 3) continue;              // -Y : le sol
            const d = faces[f];
            for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
                const u = ((i + 0.5) / n) * 2 - 1;
                // v > 0 = vers le HAUT de l'image. Rangée 0 = bas : v croît avec j ;
                // rangée 0 = haut : v décroît.
                const rang = ((j + 0.5) / n) * 2 - 1;
                const v = this._retournee ? rang : -rang;
                const r2 = 1 + u * u + v * v;
                const d3 = Math.pow(r2, 1.5);
                const dw = 1 / d3;                    // angle solide du texel
                const cos = f === 2 ? (1 / Math.sqrt(r2)) : (v > 0 ? v / Math.sqrt(r2) : 0);
                if (cos <= 0) continue;
                const w = cos * dw;
                const o = (j * n + i) * 4;
                nr += canal(d, o) * w; ng += canal(d, o + 1) * w; nb += canal(d, o + 2) * w;
                den += w;
            }
        }
        return den > 0 ? { r: nr / den, g: ng / den, b: nb / den } : null;
    }

    dispose() {
        this.suspendre();
        this._rt?.dispose?.();
        if (this._privee) {
            this._privee.scene.traverse((o) => { o.geometry?.dispose?.(); o.material?.dispose?.(); });
        }
        this._privee = null; this._rt = null; this._cam = null;
    }
}
