/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * ============================================================================
 *  PanneauLumieres.js , la fenêtre Lumières
 * ============================================================================
 *
 *  Rôle : câbler les curseurs et les boutons de la fenêtre Lumières, et refléter
 *  l'état des lumières dans ces commandes. Seule partie des lumières qui touche au DOM.
 *
 *  Les lumières et leurs réglages appartiennent au `TegulaLightsManager` reçu
 *  au constructeur, rangé dans `this.m`.
 *
 *  Dépendances : shared/Traduction.js, shared/Eclairage.js.
 *
 *  ⚠️ La fenêtre SURVIT aux changements de modèle, le gestionnaire non : un
 *     écouteur passe par `_ecouter`, ou relit au clic `el._tegulaLights` posé
 *     par `_lier`. `dispose()` rend au panneau ce qui lui a été accroché.
 * ============================================================================
 */

import { t } from '../shared/Traduction.js';
import { HEMI_INTENSITE_MAX, DIR_INTENSITE_MAX, plageIntensite, plagesPosition } from '../shared/Eclairage.js';

/**
 * Pose les écouteurs des crans de résolution d'ombre, une fois pour toutes.
 *
 * ⚠️ HORS DE LA CLASSE, et ce n'est pas indifférent : définis dans une méthode
 * où une autre fermeture lit `this`, ces écouteurs garderaient dans leur
 * contexte le panneau qui les a posés, donc son gestionnaire et son viewer,
 * accrochés au segment qui survit aux changements de modèle (un viewer détruit
 * retenu, mesuré par instantané de tas). Ils relisent le gestionnaire et le
 * reflet sur l'élément au moment du clic.
 *
 * @param {HTMLElement} resSeg  le segment `#shadowResSeg`
 */
function brancherCransResolution(resSeg) {
    resSeg.querySelectorAll('.tg-seg-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
            const brut = btn.dataset.res;
            resSeg._tegulaLights?.definirResolutionOmbre(brut === 'auto' ? null : parseInt(brut, 10));
            resSeg._refleter?.();
        });
    });
}

export class PanneauLumieres {

    /** @param {object} gestionnaire  le `TegulaLightsManager` dont le panneau montre l'état */
    constructor(gestionnaire) {
        this.m = gestionnaire;
    }

    /**
     * UNIQUE point d'écriture lumière -> panneau : intensités, couleurs et
     * position (X, Y, Z) de la directionnelle, avec leurs plages.
     *
     * ⚠️⚠️ SENS UNIQUE, ET C'EST TOUTE LA RÈGLE. Les curseurs ne servent PAS de
     * magasin d'état : ils reflètent la lumière, et seul l'utilisateur qui les
     * touche écrit dans l'autre sens. Initialiser le panneau en émettant leur
     * événement `input` réécrirait dans la lumière la valeur du curseur, bornée et
     * arrondie au pas : la lumière enregistrée ne serait pas restituée, la
     * recalibration des intensités serait annulée, et l'éclairage dépendrait de la
     * boîte partielle vue à cet instant.
     *
     * ⚠️ LES PLAGES S'ÉTENDENT POUR CONTENIR LA VALEUR, elles ne la bornent
     * jamais. Une plage calculée sur la seule taille du modèle ne contient ni une
     * lumière enregistrée loin de lui, ni le soleil, posé à deux fois sa taille :
     * le navigateur afficherait la valeur rabattue, et le premier contact avec le
     * curseur téléporterait la lumière.
     *
     * ⚠️ AUCUN ÉVÉNEMENT N'EST ÉMIS : chaque curseur serait relu par son propre
     * écouteur.
     *
     * Le panneau n'est pas toujours ouvert, ni même chargé : recherche par
     * identifiant et gardes. Appelée à chaque pointeur par le glissé de
     * `LightDrag` : les attributs ne sont réécrits que s'ils changent.
     *
     * @param {HTMLElement|null} [conteneur]  panneau où chercher les commandes
     */
    _majCurseursDirection(conteneur = null) {
        const L = this.m.dirLight, H = this.m.hemiLight;
        if (!L) return;
        const q = (id) => conteneur?.querySelector?.('#' + id) ?? document.getElementById(id);
        const attr = (el, nom, val) => { if (el[nom] !== val) el[nom] = val; };

        const intensite = (id, valeur, plafond) => {
            const sl = q(id);
            if (!sl || !Number.isFinite(valeur)) return;
            const pl = plageIntensite(valeur, plafond);
            attr(sl, 'min', String(pl.min));
            attr(sl, 'max', String(pl.max));
            attr(sl, 'step', String(pl.step));
            sl.value = valeur.toFixed(2);
        };
        intensite('hemiLightIntensity', H?.intensity, HEMI_INTENSITE_MAX);
        intensite('dirLightIntensity', L.intensity, DIR_INTENSITE_MAX);

        const couleur = (id, c) => { const el = q(id); if (el && c) el.value = '#' + c.getHexString(); };
        couleur('hemiLightSkyColor', H?.color);
        couleur('hemiLightGroundColor', H?.groundColor);
        couleur('dirLightColor', L.color);

        const p = L.position;
        if (![p.x, p.y, p.z].every(Number.isFinite)) return;
        const plages = plagesPosition(p, L.target.position, this.m.maxDimension);
        const axe = (id, valeur, pl) => {
            const sl = q(id);
            if (!sl) return;
            attr(sl, 'min', pl.min.toFixed(4));
            attr(sl, 'max', pl.max.toFixed(4));
            attr(sl, 'step', pl.step.toFixed(4));
            sl.value = valeur.toFixed(4);
        };
        axe('dirLightX', p.x, plages.X);
        axe('dirLightY', p.y, plages.Y);
        axe('dirLightZ', p.z, plages.Z);
    }

    /**
     * Le libellé et l'état du bouton « Ombrages » suivent `_shadowsEnabled`.
     * Un seul exemplaire : `toggleShadows` et la restitution d'une configuration
     * enregistrée en ont besoin.
     */
    _refleterBoutonOmbres(btn = null) {
        const label = this.m._shadowsEnabled ? t('lumieres.ombrages.desactiver') : t('lumieres.ombrages.activer');
        const syncBtn = (b) => { if (b) { b.textContent = label; b.classList.toggle('active', this.m._shadowsEnabled); } };
        syncBtn(btn);
        // Cherche le bouton dans le panel lumières en priorité, puis dans le DOM global
        const panelBtn = this.m.v?.lightsPannel?.querySelector?.('#toggleShadows')
            ?? document.getElementById('toggleShadows');
        if (panelBtn !== btn) syncBtn(panelBtn);
    }

    /**
     * Câble les commandes de la fenêtre Lumières (lumières, exposition, ombres) et
     * y monte l'occlusion ambiante. Rejouée à chaque modèle.
     *
     * @param {HTMLElement} container  contenu de la fenêtre
     */
    setupLightControls(container) {
        // ⚠️⚠️ AVANT LE GARDE `if (!this.m.dirLight)` PLUS BAS. L'occlusion
        // ambiante vit dans cette fenêtre, mais son gestionnaire naît avec le
        // panneau OUTILS : si cette méthode sortait sans l'avoir monté, le groupe
        // resterait vide, sans une erreur.
        //
        // ⚠️ IDEMPOTENT ET TENTÉ DES DEUX CÔTÉS : `UIManager` essaie aussi, à la
        // création du panneau. Aucun ordre n'est garanti entre les deux fenêtres,
        // et `monterOcclusion` ne fait rien si la place est déjà la bonne.
        this.m.v?.ssaoPanel?.monterOcclusion?.(container.querySelector('#ssao-container'));

        if (!this.m.dirLight) {
            console.error("❌ La DirectionalLight n'existe pas encore ! Avez-vous appelé adjustLighting() ?");
            return;
        }

        this._brancherHemisphere(container);
        this._brancherDirectionnelle(container);
        this._brancherSuiviCamera(container);
        this._brancherExposition(container);

        this.m._lumiereChangee();

        this._brancherBoutonOmbres(container);
        this._brancherResolutionOmbre(container);
    }

    /** Intensité et couleurs de la lumière hémisphérique. */
    _brancherHemisphere(container) {
        const intensite = container.querySelector('#hemiLightIntensity');
        const ciel      = container.querySelector('#hemiLightSkyColor');
        const sol       = container.querySelector('#hemiLightGroundColor');
        if (intensite) {
            this._ecouter(intensite, 'input', () => {
                this.m.hemiLight.intensity = parseFloat(intensite.value);
                this.m._hemisphereChangee();
            });
        }
        if (ciel) {
            this._ecouter(ciel, 'input', () => {
                this.m.hemiLight.color.set(ciel.value);
                this.m._hemisphereChangee();
            });
        }
        if (sol) {
            this._ecouter(sol, 'input', () => {
                this.m.hemiLight.groundColor.set(sol.value);
                this.m._hemisphereChangee();
            });
        }
    }

    /** Intensité, couleur et position (X, Y, Z) de la lumière directionnelle. */
    _brancherDirectionnelle(container) {
        const intensite = container.querySelector('#dirLightIntensity');
        const couleur   = container.querySelector('#dirLightColor');
        if (intensite) {
            this._ecouter(intensite, 'input', () => {
                this.m.dirLight.intensity = parseFloat(intensite.value);
            });
        }
        if (couleur) {
            this._ecouter(couleur, 'input', () => {
                this.m.dirLight.color.set(couleur.value);
            });
        }
        for (const axe of ['x', 'y', 'z']) {
            const input = container.querySelector('#dirLight' + axe.toUpperCase());
            if (!input) continue;
            this._ecouter(input, 'input', () => {
                this.m.dirLight.position[axe] = parseFloat(input.value);
                this.m._lumiereChangee();
            });
        }
    }

    /**
     * Repère du pilotage au glissé (Maj + souris), voir tools/LightDrag.js.
     * Décoché : la direction est figée en espace monde et la lumière reste
     * solidaire du modèle. Coché : elle est réappliquée en espace vue à chaque
     * mouvement de caméra, comme une lampe frontale.
     */
    _brancherSuiviCamera(container) {
        const followCamInput = container.querySelector('#lightFollowCamera');
        if (!followCamInput) return;
        followCamInput.checked = !!this.m.v?._lightFollowsCamera;
        this._ecouter(followCamInput, 'change', () => {
            this.m.v?._lightDrag?.setFollowCamera(followCamInput.checked);
        });
    }

    /**
     * Exposition du rendu tonal. L'opérateur (Khronos PBR Neutral) est fixe et
     * compilé dans le shader ; `toneMappingExposure` est un simple uniform :
     * aucun matériau à recompiler, le curseur est sans temps d'arrêt.
     */
    _brancherExposition(container) {
        const toneExpInput = container.querySelector('#toneExposure');
        const toneExpValue = container.querySelector('#toneExposureValue');
        if (!toneExpInput) return;
        const cur = this.m.v?.renderer?.toneMappingExposure;
        if (Number.isFinite(cur)) {
            toneExpInput.value = cur;
            if (toneExpValue) toneExpValue.textContent = Number(cur).toFixed(2);
        }
        this._ecouter(toneExpInput, 'input', () => {
            const exp = parseFloat(toneExpInput.value);
            if (!Number.isFinite(exp) || !this.m.v?.renderer) return;
            this.m.v.renderer.toneMappingExposure = exp;
            if (toneExpValue) toneExpValue.textContent = exp.toFixed(2);
            this.m.v._exitSuperLowAndWake?.('exposure');
            this.m.v.requestRender?.();
        });
    }

    /**
     * Bouton « Ombrages ».
     *
     * ⚠️⚠️ L'ÉCOUTEUR NE CAPTURE JAMAIS `this` : `new Tegula3D` est refait à
     * chaque modèle alors que ce panneau survit. Lié à `this`, le bouton agirait
     * sur le gestionnaire d'un viewer DÉTRUIT : son libellé basculerait sans que
     * les ombres du modèle affiché changent. L'écouteur est posé une fois, la
     * référence est relue au clic.
     */
    _brancherBoutonOmbres(container) {
        const toggleShadowsBtn = container.querySelector('#toggleShadows');
        if (toggleShadowsBtn) this._lier(toggleShadowsBtn);
        if (toggleShadowsBtn && !toggleShadowsBtn.dataset.bound) {
            toggleShadowsBtn.addEventListener('click', () => toggleShadowsBtn._tegulaLights?.toggleShadows(toggleShadowsBtn));
            toggleShadowsBtn.dataset.bound = '1';
        }
    }

    /**
     * Résolution de la carte d'ombre. Le segment REFLÈTE l'état du gestionnaire,
     * il ne le pose pas : cette méthode est rejouée à chaque modèle, et un cran
     * écrit en dur dans le gabarit afficherait « Auto » sur un choix manuel en
     * vigueur.
     */
    _brancherResolutionOmbre(container) {
        const resSeg = container.querySelector('#shadowResSeg');
        const refleterResolution = () => this._refleterResolution(container);
        // Gestionnaire ET reflet relus à chaque clic (voir le bouton des ombrages) :
        // `refleterResolution` lit `this.m._resolutionOmbre` du viewer courant.
        if (resSeg) { this._lier(resSeg); resSeg._refleter = refleterResolution; }
        if (resSeg && !resSeg.dataset.bound) {
            brancherCransResolution(resSeg);
            resSeg.dataset.bound = '1';
        }
        // Mémorisé pour que `verrouillerBoutonOmbres` rejoue le reflet quand le
        // bouton est grisé après ce passage.
        this._refleterResolutionOmbre = refleterResolution;
        refleterResolution();
    }

    /** Reflète la résolution d'ombre choisie (cran allumé, disponibilité, aide). */
    _refleterResolution(container) {
        const resSeg   = container.querySelector('#shadowResSeg');
        const resHint  = container.querySelector('#shadowResHint');
        const resGroup = container.querySelector('#shadowResGroup');
        const choisie = this.m._resolutionOmbre;
        resSeg?.querySelectorAll('.tg-seg-btn').forEach((b) => {
            const v = b.dataset.res === 'auto' ? null : parseInt(b.dataset.res, 10);
            b.classList.toggle('is-active', v === choisie);
        });

        // ⚠️⚠️ LA DISPONIBILITÉ SE LIT SUR LE BOUTON « Ombrages », JAMAIS SUR UNE
        // SECONDE RÈGLE. `_disableShadowsHard` coupe les ombres EN DUR sur un
        // nuage de points (un point n'a pas de normale) et grise ce bouton.
        // Réécrire ici la même condition ferait deux règles, qui en divergeant
        // laissent un état incohérent.
        //
        // Sans ce reflet, le segment resterait offert et INOPÉRANT sur un nuage :
        // quatre crans qui ne changent rien se lisent comme une panne.
        const btnOmbres = container.querySelector('#toggleShadows');
        const dispo = !(btnOmbres?.disabled);
        resGroup?.classList.toggle('is-indisponible', !dispo);
        resSeg?.querySelectorAll('.tg-seg-btn')
              .forEach((b) => { b.disabled = !dispo; });

        if (!resHint) return;
        if (!dispo) {
            // Grisé sans explication, un réglage se lit comme une panne.
            resHint.textContent = t('lumieres.ombres.resolution.indisponible');
            return;
        }
        const taille = choisie ?? this.m._resolutionOmbreAuto;
        // L'aide DIT LA VALEUR EN VIGUEUR, y compris en automatique : sans cela
        // « Auto » ne renseigne sur rien, et l'on ne peut pas savoir si un cran
        // chiffré changerait quelque chose.
        resHint.textContent = choisie === null
            ? t('lumieres.ombres.resolution.auto').replaceAll('{n}', taille)
            : t('lumieres.ombres.resolution.aide').replaceAll('{n}', taille);
    }

    /**
     * Pose UN écouteur par (élément, type), en retirant celui du viewer précédent.
     *
     * ⚠️⚠️ Le panneau des lumières SURVIT aux changements de modèle, `new Tegula3D`
     * non, et `setupLightControls` est rejouée à chaque modèle. Un simple
     * `addEventListener` y empilerait un écouteur par modèle, chacun retenant le
     * gestionnaire, donc le viewer, la scène et le moteur d'un modèle détruit. Les
     * écouteurs liés une seule fois sous garde `dataset.bound` relisent
     * `el._tegulaLights` à la place.
     */
    _ecouter(el, type, fn) {
        if (!el) return;
        const reg = el.__ecouteursLumieres ??= {};
        if (reg[type]) el.removeEventListener(type, reg[type]);
        reg[type] = fn;
        el.addEventListener(type, fn);
        (this._ecoutes ??= []).push([el, type, fn]);
    }

    /** Relie un élément du panneau PERSISTANT à ce gestionnaire (voir `dispose`). */
    _lier(el) {
        el._tegulaLights = this.m;
        (this._elementsLies ??= new Set()).add(el);
    }

    /**
     * Rend au panneau persistant ce que ce gestionnaire lui a accroché.
     *
     * ⚠️⚠️ Le panneau des lumières SURVIT aux changements de modèle et à la
     * fermeture de la fenêtre. Des références `_tegulaLights` et des écouteurs dont
     * la fermeture capture `this` ancreraient depuis le DOM le DERNIER viewer, avec
     * sa scène, son TilesRenderer et ses textures. Appelée par
     * `Tegula3D.destroy()`.
     */
    dispose() {
        for (const [el, type, fn] of this._ecoutes ?? []) {
            try {
                const reg = el.__ecouteursLumieres;
                if (reg && reg[type] === fn) { el.removeEventListener(type, fn); delete reg[type]; }
            } catch (_) { /* un élément à la fois */ }
        }
        this._ecoutes = null;
        for (const el of this._elementsLies ?? []) {
            try { if (el._tegulaLights === this.m) { el._tegulaLights = null; delete el._refleter; } } catch (_) {}
        }
        this._elementsLies = null;
    }

    /**
     * Prépare le panneau pour la lumière COURANTE : plages, valeurs, couleurs,
     * bouton d'ombrages. Ne modifie JAMAIS la lumière , voir
     * `_majCurseursDirection`. Appelée à chaque modèle et à la première
     * ouverture de la fenêtre.
     */
    initializeLightControls(container) {
        // ⚠️ AVANT TOUT AUTRE ACCÈS : le gabarit peut se charger avant que
        // `adjustLighting` ait créé les lumières (`onPopupContentLoad`).
        if (!this.m.dirLight || !this.m.hemiLight || !container) {
            console.warn("⚠ Lumières absentes, sliders non initialisés.");
            return;
        }

        this._majCurseursDirection(container);

        this.m.dirLight.target.updateMatrixWorld(true);
        this.m.dirLight.shadow.camera.updateProjectionMatrix();

        if (typeof this.m.redraw === 'function') this.m.redraw();

        this.m.dirLight.updateMatrixWorld(true);
        this.m.dirLight.target.updateMatrixWorld(true);
        this.m.scene.updateMatrixWorld(true);
        this.m.camera.updateMatrixWorld(true);

        if (this.m.dirLightHelper) this.m.dirLightHelper.update();
        if (this.m.shadowCameraHelper) this.m.shadowCameraHelper.update();

        const toggleShadowsBtn = container.querySelector('#toggleShadows');
        if (toggleShadowsBtn) {
            toggleShadowsBtn.textContent = this.m._shadowsEnabled ? t('lumieres.ombrages.desactiver') : t('lumieres.ombrages.activer');
            toggleShadowsBtn.classList.toggle('active', this.m._shadowsEnabled);
            // Seul un nuage de points neutralise le bouton : un point n'a pas de
            // normale, il ne projette aucune ombre. ⚠️ Toute autre règle posée ici
            // divergerait de `_disableShadowsHard` et laisserait des ombres
            // allumées sans moyen de les éteindre.
            //
            // ⚠️ LE TYPE SE LIT SUR LES DEUX SOURCES : `ModelType` vaut null sur
            // certains nuages même après chargement. Lu seul, ce test RÉACTIVERAIT
            // le bouton que `_disableShadowsHard` vient de griser.
            toggleShadowsBtn.disabled = (this.m.v?.ModelType === 'pointCloud')
                || (this.m.v?.params?.modelType === 'pointCloud');
        }

        console.log("💡 DirectionalLight pos =", this.m.dirLight.position.toArray());
        console.log("🎯 Target pos =", this.m.dirLight.target.position.toArray());

        // ⚠️ Le bouton vient d'être réarmé ou grisé selon le type du modèle :
        // le segment de finesse le suit, sinon un mesh ouvert après un nuage de
        // points garde l'aide « un nuage ne projette pas d'ombres ».
        this._refleterResolutionOmbre?.();
    }

    /** Neutralise le bouton « Ombrages » : le modèle ne peut pas porter d'ombres. */
    verrouillerBoutonOmbres() {
        const btn = this.m.v?.lightsPannel?.querySelector?.('#toggleShadows')
            ?? document.getElementById('toggleShadows');
        if (btn) {
            btn.disabled = true;
            btn.textContent = t('lumieres.ombrages.activer');
            btn.classList.remove('active');
        }
        // Le segment de finesse suit : il ne réglerait plus rien.
        this._refleterResolutionOmbre?.();
    }

    /**
     * Le curseur d'exposition suit la valeur restituée avec le modèle.
     *
     * @param {number} exposition
     */
    refleterExposition(exposition) {
        const sl = document.getElementById('toneExposure');
        const va = document.getElementById('toneExposureValue');
        if (sl) sl.value = exposition;
        if (va) va.textContent = Number(exposition).toFixed(2);
    }
}
