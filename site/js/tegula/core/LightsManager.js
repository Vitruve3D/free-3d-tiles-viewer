/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * ============================================================================
 *  LightsManager.js – Gestion des lumières principales du moteur Tegula3D
 *  Tegula – (c) 2025
 * ============================================================================
 *
 *  Rôle :
 *  ------
 *   - Création et configuration des lumières globales de la scène.
 *   - DirectionalLight : éclairage principal du modèle.
 *   - HemisphereLight  : éclairage d'ambiance.
 *   - Mise à jour dynamique des intensités, couleurs et directions.
 *   - Intégration avec les systèmes Hillshade, Sky et contrôles caméra.
 *
 *  Contenu :
 *  ---------
 *   - class TegulaLightsManager : l'orchestrateur et l'état des lumières.
 *       • adjustLighting, applyDefaultLighting, applyJsonLighting
 *       • recalibrerSurTaille, resetLighting, finalizeLighting
 *       • addHelpers() / clearHelpers()
 *       • getHemiLight() / getDirLight() / getlightHelpers()
 *   - Délégué, avec les mêmes noms sur ce gestionnaire :
 *       • les ombres portées      OmbresPortees.js
 *       • la liaison au soleil    LiaisonSoleil.js
 *       • la fenêtre Lumières     ui/PanneauLumieres.js
 *       • l'environnement         PersistanceEnvironnement.js
 *
 *  Dépendances :
 *  -------------
 *   - Three.js
 *   - shared/Utils.js, shared/Eclairage.js, les quatre fichiers ci-dessus
 *
 *  Auteur :
 *   Olivier Bigot – Tegula
 *
 *  Licence : Mozilla Public License 2.0 (MPL-2.0), voir le fichier LICENSE.
 * ============================================================================
 */

import * as THREE from 'three';
import { getModelSize, poserOmbrePortee } from '../shared/Utils.js';
import { intensitesAuto, directionParDefaut } from '../shared/Eclairage.js';
import { OmbresPortees } from './OmbresPortees.js';
import { LiaisonSoleil } from './LiaisonSoleil.js';
import { PanneauLumieres } from '../ui/PanneauLumieres.js';
import { restituerEnvironnement, restituerEnsoleillement } from './PersistanceEnvironnement.js';

export class TegulaLightsManager {

    constructor(scene, camera, tilesRenderer, viewer = null) {
        this.scene = scene;
        this.camera = camera;
        this.renderer = null;
        this.tilesRenderer = tilesRenderer;
        this.v = viewer;

        // Les trois familles de travail ; l'état reste sur ce gestionnaire.
        this.ombres        = new OmbresPortees(this);
        this.liaisonSoleil = new LiaisonSoleil(this);
        this.panneau       = new PanneauLumieres(this);

        /** État de l'éclairage avant la liaison au soleil, voir `lierAuCiel`. */
        this._avantLien = null;

        this.helpers = [];

        this.hemiLight = null;
        this.dirLight = null;
        this.dirLightHelper = null;
        this.shadowCameraHelper = null;

        this.redraw = false;
        this.maxDimension = undefined;
        // ⚠️ PAS D'OMBRES PORTÉES PAR DÉFAUT SUR UN APPAREIL TACTILE : la carte
        // d'ombre est redessinée à chaque bascule de tuile, occupe 16 à 64 Mo et
        // fait chauffer l'appareil. Elles restent disponibles à la main (bouton
        // « Ombrages »), et `?ombres=1` les rétablit d'emblée.
        //
        // Partout ailleurs elles sont allumées, modèles `none` compris : ce mode
        // dit comment on oriente un modèle, jamais s'il repose sur un sol. Seuls
        // les nuages de points les coupent, un point n'ayant pas de normale.
        this._ombresChoisies = false;
        this._shadowsEnabled = !this._sansOmbres();

        // Résolution de la carte d'ombre choisie à la main. `null` = AUTOMATIQUE,
        // c'est-à-dire la table de `_configureShadowQuality`, qui dérive la
        // taille de la carte de celle du modèle.
        this._resolutionOmbre = null;
        // La dernière valeur rendue par l'automatique, pour que le panneau puisse
        // l'AFFICHER. Sans elle, « Auto » ne dirait pas où l'on en est.
        this._resolutionOmbreAuto = 2048;

        // Désactivation immédiate des ombres dès que le type « nuage de points »
        // est confirmé, sans attendre `adjustLighting`.
        this.v?.on?.('modelTypeDetected', ({ type }) => {
            if (type === 'pointCloud') this._enforcePointCloudShadowMode();
        });
    }

    /**
     * Crée les deux lumières du modèle chargé, les règle et câble la fenêtre
     * Lumières. Appelée une fois par modèle.
     *
     * ⚠️ Elle SUPPRIME les lumières en place et refait `initialState`, l'état
     * auquel « Réinit. » ramène.
     *
     * @param {THREE.Scene} scene
     * @param {object} tilesRenderer   moteur de tuiles, pour la taille du modèle
     * @param {object|string|null} conf `light_settings` du modèle, ou adresse d'un
     *        JSON ; absent, l'éclairage par défaut s'applique
     * @param {HTMLElement|null} lightsPopup  contenu de la fenêtre Lumières
     * @param {object} renderer
     */
    async adjustLighting(scene, tilesRenderer, conf, lightsPopup, renderer) {
        this.renderer = renderer || this.renderer;

        if (scene.dirLight) {
            scene.remove(scene.dirLight);
            if (scene.dirLight.target) scene.remove(scene.dirLight.target);
        }
        if (scene.hemiLight) scene.remove(scene.hemiLight);

        this.dirLight = new THREE.DirectionalLight(0xffffff, 1);
        // Palette « ciel adouci, sol ambré ».
        //
        // Dans une HemisphereLight c'est le CIEL qui domine, puisqu'il éclaire
        // par le haut ; le sol ne se voit que sur les faces tournées vers le
        // bas. Pour réchauffer une scène, c'est donc le ciel qu'il faut
        // réchauffer, ce qui est contre-intuitif : un ciel nettement bleu
        // (rapport bleu/rouge de 1,24) refroidit tout, malgré un sol beige.
        //
        //   ciel #cfdde4 : B/R 1,10, une pointe de bleu sans refroidir
        //   sol  #d9c09b : R/B 1,40, chaleur perceptible dans les creux
        this.hemiLight = new THREE.HemisphereLight(0xcfdde4, 0xd9c09b, 1);

        if (renderer) renderer.shadowMap.needsUpdate = true;

        if (!scene.children.includes(this.dirLight.target)) {
            scene.add(this.dirLight.target);
        }

        const { size } = getModelSize(tilesRenderer);
        this.maxDimension = Math.max(size.x, size.y, size.z) || 100;

        if (!conf) {
            this.applyDefaultLighting(scene, tilesRenderer);

            this.initialState = {
                hemiLight: {
                    intensity: this.hemiLight.intensity,
                    color: this.hemiLight.color.getHex(),
                    groundColor: this.hemiLight.groundColor.getHex(),
                },
                dirLight: {
                    intensity: this.dirLight.intensity,
                    color: this.dirLight.color.getHex(),
                    position: this.dirLight.position.clone(),
                    target: this.dirLight.target.position.clone(),
                }
            };

            this.finalizeLighting(scene);

            // ⚠️ SENS UNIQUE : lumière -> curseurs, jamais l'inverse. Réécrire dans
            // la lumière les valeurs des curseurs les bornerait sur la boîte
            // partielle du premier cadrage. Voir `_majCurseursDirection`.
            if (lightsPopup) {
                this.setupLightControls(lightsPopup);
                this.initializeLightControls(lightsPopup);
            }

            this.fitShadowCameraToModel();
            if (this.renderer) this.renderer.shadowMap.needsUpdate = true;

        } else {
            try {
                const data = (conf && typeof conf === 'object')
                    ? conf
                    : await (await fetch(conf)).json();
                console.log("✅ Configuration des lumières chargée :", data);

                // ⚠️ UNE CONFIGURATION PEUT NE PORTER QUE L'ENVIRONNEMENT, ou une
                // seule des deux lumières. Rien d'autre ne positionne la
                // directionnelle (`fitShadowCameraToModel` ne la déplace pas) : on
                // part donc de l'éclairage par défaut, que la configuration écrase
                // ensuite pour tout ce qu'elle porte.
                if (!data?.directionalLight || !data?.hemisphereLight) {
                    this.applyDefaultLighting(scene, tilesRenderer);
                }
                this.applyJsonLighting(data);
                // Une cible absente de la configuration reste à l'origine du
                // monde : on la ramène au centre du modèle.
                if (data?.directionalLight && !data.directionalLight.target) {
                    this._viserCentreDuModele(tilesRenderer);
                }
                this.finalizeLighting(scene);

                this.initialState = {
                    hemiLight: {
                        intensity: this.hemiLight.intensity,
                        color: this.hemiLight.color.getHex(),
                        groundColor: this.hemiLight.groundColor.getHex(),
                    },
                    dirLight: {
                        intensity: this.dirLight.intensity,
                        color: this.dirLight.color.getHex(),
                        position: this.dirLight.position.clone(),
                        target: this.dirLight.target.position.clone(),
                    }
                };

                if (lightsPopup) {
                    this.setupLightControls(lightsPopup);
                    this.initializeLightControls(lightsPopup);
                }

                this.fitShadowCameraToModel();
                if (this.renderer) this.renderer.shadowMap.needsUpdate = true;

            } catch (error) {
                console.error("❌ Erreur lors du chargement de la configuration lumière :", error);
            }
        }

    }

    /**
     * Ce que fait un mouvement de la directionnelle, d'où qu'il vienne : curseur
     * X/Y/Z, « Réinit. » : mise à jour des aides, dégel de la carte d'ombre et
     * réveil du rendu. Un seul exemplaire.
     */
    _lumiereChangee() {
        if (!this.dirLight) return;
        this.dirLight.target.updateMatrixWorld(true);
        if (this.dirLightHelper) this.dirLightHelper.update();
        if (this.shadowCameraHelper) this.shadowCameraHelper.update();
        if (this.renderer) this.renderer.shadowMap.needsUpdate = true;
        if (this.v?._shadowCtl) {
            this.v._shadowCtl.frozen = false;
            this.v._shadowCtl.lightMoved = true;
        }
        this.v?._exitSuperLowAndWake?.('lightMove');
        this.v?.requestRender?.();
    }

    /**
     * Le ciel (l'hémisphérique) a changé : l'environnement que reflètent les
     * métaux en est DÉRIVÉ (`Environnement.js`) et doit suivre.
     *
     * ⚠️ À APPELER APRÈS TOUT CHANGEMENT DU CIEL (curseur, soleil décroché,
     * « Réinit. », recalibrage) : sans cela les métaux réfléchissent l'ancien
     * ciel. L'environnement se reconstruit sur signature (couleurs et intensité).
     *
     * ⚠️ UNE FOIS PAR IMAGE au plus : un glissé de curseur émet soixante
     * événements par seconde, et chaque pas change la signature.
     */
    _hemisphereChangee() {
        if (this._envRaf) return;
        this._envRaf = requestAnimationFrame(() => {
            this._envRaf = 0;
            // Le module aspect y reconstruit l'environnement des métaux.
            try { this.v?.emit?.('hemisphereChangee'); } catch (_) { /* viewer détruit */ }
        });
    }

    /** Cible de la directionnelle au centre du modèle, sans toucher à sa position. */
    _viserCentreDuModele(tilesRenderer) {
        const tr = tilesRenderer || this.tilesRenderer;
        if (!tr || !this.dirLight) return;
        const { center } = getModelSize(tr);
        this.dirLight.target.position.copy(center);
        this.dirLight.target.updateMatrixWorld();
    }

    /**
     * Pose la directionnelle sur sa direction PAR DÉFAUT, vers `centre`.
     * Voir `ELEVATION_DEFAUT_DEG` (Eclairage.js) : c'est la hauteur à laquelle les
     * intensités automatiques sont calibrées, et la direction ne dépend de rien
     * d'autre que du centre.
     *
     * @param {THREE.Vector3} centre  centre du modèle
     * @param {number} base           plus grande dimension du modèle, en mètres
     */
    _poserDirectionParDefaut(centre, base) {
        const distance = THREE.MathUtils.clamp(base * 2, 0.2, 1000);
        const dir = new THREE.Vector3(...directionParDefaut());
        this.dirLight.position.copy(centre).addScaledVector(dir, distance);
        this.dirLight.target.position.copy(centre);
        this.dirLight.target.updateMatrixWorld();
    }

    /**
     * Helper de la lumière directionnelle, à la taille du modèle : le quart de sa
     * plus grande dimension, plafonné à 20 m.
     *
     * ⚠️ UNE TAILLE FIXE EN MÈTRES ENGLOBERAIT LA CAMÉRA d'un petit modèle : le
     * carré du helper ferait des centaines de fois l'objet et l'on ne verrait
     * plus rien.
     */
    _creerHelperDirectionnel() {
        const taille = Math.min(20, Math.max(1e-3, (this.maxDimension || 80) * 0.25));
        const h = new THREE.DirectionalLightHelper(this.dirLight, taille);
        h._tailleTegula = taille;
        return h;
    }

    /**
     * Éclairage d'un modèle sans `light_settings` : intensités déduites de la
     * taille et du type, direction par défaut, ombres selon `_ombresVoulues`.
     * Les formules vivent dans `intensitesAuto` (shared/Eclairage.js).
     *
     * ⚠️ CE QUI SE RÈGLE EST UN RAPPORT, À NIVEAU TOTAL CONSTANT. Une
     * `HemisphereLight` n'est jamais occultée : ce qu'on lui ajoute part dans les
     * ombres portées et les délave. Le levier du contraste est la directionnelle ;
     * le niveau se règle à l'EXPOSITION, qui agit sur tout uniformément.
     *
     * ⚠️ LA MARGE AVANT CRAMAGE EST MINCE : une pierre claire d'albédo 0,4 sous
     * un éclairement de 10,5 sort à 1,11 avant compression tonale, juste sous le
     * point de bascule ; à 15 elle sort à 1,59 et l'opérateur Neutral l'écrase en
     * blanc.
     *
     * ⚠️ Le contraste d'un ciel clair réel est hors d'atteinte : l'hémisphérique
     * tient à elle seule le rôle du ciel, du rebond du sol et des
     * interréflexions, qu'aucun éclairage global ne calcule ici. Une face à
     * l'ombre qui paraît sombre doit le plus souvent à la texture, qui porte
     * l'ombre du jour du levé. Voir CLAUDE.md, section « Atmosphère ».
     */
    applyDefaultLighting(scene, tilesRenderer) {
        const { size, center } = getModelSize(tilesRenderer);
        this.maxDimension = Math.max(size.x, size.y, size.z, 0.01);

        const base = this.maxDimension;
        // ⚠️ LE TYPE SE LIT SUR LES DEUX SOURCES : `ModelType` vaut null sur
        // certains nuages même après chargement, tout repose alors sur
        // `params.modelType`, posé par `getModelById`.
        const estNuage = (this.v?.ModelType === 'pointCloud')
            || (this.v?.params?.modelType === 'pointCloud');
        const { hemi: hemiIntensity, dir: dirIntensity } = this._intensitesPourType(intensitesAuto(base, estNuage));
        this.hemiLight.intensity  = hemiIntensity;
        this.dirLight.intensity   = dirIntensity;
        poserOmbrePortee(this.dirLight, this._ombresVoulues(), this.renderer);

        this._poserDirectionParDefaut(center, base);

        // ⚠️ `true` : la position vient d'être posée juste au-dessus. Sans lui,
        // `configureShadows` la remplacerait par sa propre diagonale à 45°.
        this.configureShadows({}, true);
    }

    /**
     * Les intensités automatiques, corrigées pour un GLB PBR conservé tel quel
     * (`params.pbr`) : hémisphérique à zéro, directionnelle à 20 %.
     *
     * ⚠️ UN MATÉRIAU PBR N'A PAS LA MÊME ATTENTE QU'UNE TEXTURE DE RELEVÉ. Celle-ci
     *    porte déjà son éclairage, d'où une hémisphérique généreuse ; un métal ou
     *    un verre ne réfléchit que ce qu'on lui donne. C'est l'HDRI (posé d'office)
     *    qui tient le rôle du diffus, et la directionnelle ne garde que la
     *    brillance des reflets francs. Sans directionnelle l'image est terne, avec
     *    l'hémisphérique pleine le contraste se délave.
     *
     * ⚠️ ELLE NE VAUT QUE POUR LES INTENSITÉS CALCULÉES : un `light_settings`
     *    enregistré par le propriétaire passe par `applyJsonLighting` et l'emporte.
     *
     * ⚠️ L'ÉCHELLE DE L'HDRI SE CALE SUR L'HÉMISPHÉRIQUE D'ORIGINE
     *    (`hemiReference`, posé ici) : à zéro, elle éteindrait l'environnement.
     *
     * @param {{hemi: number, dir: number}} intensites  celles de `intensitesAuto`
     * @returns {{hemi: number, dir: number}}
     */
    _intensitesPourType({ hemi, dir }) {
        if (!this.v?.params?.pbr) return { hemi, dir };
        this.hemiReference = hemi;
        return { hemi: 0, dir: dir * 0.2 };
    }

    /**
     * Recalibre les INTENSITÉS sur la taille réelle du modèle, une fois qu'elle
     * est connue, et repose la directionnelle sur sa direction par défaut. Pour un
     * modèle sans `light_settings` seulement : l'appelant le garantit.
     *
     * ⚠️ POURQUOI ELLE EXISTE. `adjustLighting` est appelée UNE FOIS, au premier
     * `tiles-load-end` dont la boîte n'est pas vide, donc sur les quelques tuiles
     * arrivées à cet instant, pas sur le modèle. Les deux intensités dérivant de
     * `log10(taille + 1)`, une taille sous-estimée donne un modèle durablement
     * sous-éclairé.
     *
     * ⚠️⚠️ NE PAS RAPPELER `adjustLighting` À LA PLACE. Elle SUPPRIME et
     * RECRÉE les deux lumières, réinitialise `initialState` et reconstruit les
     * commandes du panneau : la rejouer périodiquement effacerait l'instantané
     * auquel « Réinit. » ramène, et repartirait de zéro le réglage en cours.
     *
     * ⚠️ NE PAS APPELER `configureShadows` NI `_configureShadowQuality` : sous
     * WebGL elles font `shadow.map.dispose()`, et répétées elles font disparaître
     * le modèle. `fitShadowCameraToModel` ne fait que redimensionner le tronc
     * d'ombre.
     *
     * @returns {boolean} vrai si quelque chose a changé.
     */
    recalibrerSurTaille(tilesRenderer) {
        const tr = tilesRenderer || this.tilesRenderer;
        if (!tr || !this.dirLight || !this.hemiLight) return false;

        const { size, center } = getModelSize(tr);
        const base = Math.max(size.x, size.y, size.z, 0.01);
        // Une taille qui n'a pas bougé de plus de 1 % ne change aucune
        // intensité de façon perceptible : on s'arrête là plutôt que de
        // repeindre le panneau pour rien.
        if (this.maxDimension && Math.abs(base - this.maxDimension) <= this.maxDimension * 0.01) {
            return false;
        }
        this.maxDimension = base;

        // Mêmes formules et même lecture du type que `applyDefaultLighting`.
        const estNuage = (this.v?.ModelType === 'pointCloud')
            || (this.v?.params?.modelType === 'pointCloud');
        const { hemi: hemiIntensity, dir: dirIntensity } = this._intensitesPourType(intensitesAuto(base, estNuage));

        this.hemiLight.intensity = hemiIntensity;
        this.dirLight.intensity  = dirIntensity;
        this._poserDirectionParDefaut(center, base);

        // L'instantané suit, sinon décocher « Lier l'éclairage au soleil »
        // rendrait les intensités calculées sur le fragment.
        if (this.initialState?.hemiLight) this.initialState.hemiLight.intensity = hemiIntensity;
        if (this.initialState?.dirLight) {
            this.initialState.dirLight.intensity = dirIntensity;
            this.initialState.dirLight.position = this.dirLight.position.clone();
            this.initialState.dirLight.target   = this.dirLight.target.position.clone();
        }

        this.fitShadowCameraToModel();
        // Dégel de la carte d'ombre, surtout pas par une reconfiguration.
        if (this.v?._shadowCtl) this.v._shadowCtl.lightMoved = true;
        else if (this.renderer) this.renderer.shadowMap.needsUpdate = true;

        // Les curseurs ne sont qu'un reflet : on les recale SANS émettre leur
        // événement `input`, qui réécrirait dans la lumière la valeur du curseur et
        // annulerait la recalibration.
        try { this._majCurseursDirection(); } catch (_) {}
        this._hemisphereChangee();

        console.info(`💡 lumières recalibrées sur ${base.toFixed(1)} m : `
            + `directionnelle ${dirIntensity.toFixed(2)}, diffuse ${hemiIntensity.toFixed(2)}`);
        return true;
    }

    /**
     * Restitue une configuration de lumières (`light_settings`) : environnement,
     * hémisphérique, directionnelle, ombres puis ensoleillement. Tout ce qui est
     * absent reste en l'état.
     *
     * @param {object} data
     * @param {HTMLElement|null} [container]  panneau à resynchroniser ensuite
     */
    applyJsonLighting(data, container = null) {
        this._appliquerEnvironnement(data?.environnement);

        if (data.hemisphereLight) {
            this.hemiLight.color.set(data.hemisphereLight.color);
            this.hemiLight.groundColor.set(data.hemisphereLight.groundColor);
            this.hemiLight.intensity = data.hemisphereLight.intensity;
            if (data.hemisphereLight.position) {
                this.hemiLight.position.set(
                    data.hemisphereLight.position.x,
                    data.hemisphereLight.position.y,
                    data.hemisphereLight.position.z
                );
            }
        }

        if (data.directionalLight) {
            this.dirLight.color.set(data.directionalLight.color);
            this.dirLight.intensity = data.directionalLight.intensity;
            this.dirLight.position.set(
                data.directionalLight.position.x,
                data.directionalLight.position.y,
                data.directionalLight.position.z
            );
            if (data.directionalLight.target) {
                const t = data.directionalLight.target;
                this.dirLight.target.position.set(t.x, t.y, t.z);
                this.dirLight.target.updateMatrixWorld();
            }
            if (!this.scene.children.includes(this.dirLight.target)) {
                this.scene.add(this.dirLight.target);
            }
            // ⚠️ `castShadow: false` ENREGISTRÉ EST UNE INTENTION : le propriétaire
            // a éteint les ombres. Seule la valeur FAUSSE est fiable, un `true`
            // pouvant venir d'une configuration qui a lu le drapeau, toujours vrai
            // sous WebGPU où l'extinction passe par `shadow.intensity`.
            // `_shadowsEnabled` fait foi pour le bouton et pour la boucle.
            //
            // ⚠️ Le banc d'essai GPU de `ModelLoader` rallume les ombres sur une
            // machine rapide : il respecte ce choix grâce à `_extinctionEnregistree`.
            if (data.directionalLight.castShadow === false) {
                this._shadowsEnabled = false;
                this._extinctionEnregistree = true;
                this._refleterBoutonOmbres();
            }
            poserOmbrePortee(this.dirLight, this._ombresVoulues(), this.renderer);
            if (data.directionalLight.shadow) {
                this.configureShadows(data.directionalLight.shadow.camera, true);
            }
        }

        restituerEnsoleillement(this, data?.environnement?.soleil);

        if (container instanceof HTMLElement) {
            requestAnimationFrame(() => {
                this.initializeLightControls(container);
                console.log("🎛️ Sliders synchronisés avec configuration JSON.");
            });
        }
    }

    /** « Réinit. » : rend les lumières à leur état du chargement (`initialState`). */
    resetLighting() {
        if (!this.initialState || !this.dirLight || !this.hemiLight) {
            console.warn("⚠ Aucune configuration initiale enregistrée.");
            return;
        }

        // ⚠️ « RÉINIT. » DÉLIE LE SOLEIL AVANT DE RESTAURER. Une liaison qui
        // survivrait au retour à l'état initial laisserait la case cochée et
        // `_avantLien` périmé : le curseur de soleil replacerait la lumière, et
        // décocher la case restaurerait un état d'AVANT la réinitialisation.
        const etaitLie = !!this._avantLien;
        if (etaitLie) this.delierDuCiel();

        this.hemiLight.intensity = this.initialState.hemiLight.intensity;
        this.hemiLight.color.setHex(this.initialState.hemiLight.color);
        this.hemiLight.groundColor.setHex(this.initialState.hemiLight.groundColor);

        this.dirLight.intensity = this.initialState.dirLight.intensity;
        this.dirLight.color.setHex(this.initialState.dirLight.color);
        this.dirLight.position.copy(this.initialState.dirLight.position);
        this.dirLight.target.position.copy(this.initialState.dirLight.target);

        // Les curseurs reflètent, puis la carte d'ombre est dégelée.
        this._majCurseursDirection();
        this._hemisphereChangee();
        this._lumiereChangee();
        // La case « lier au soleil » est dans le panneau Réglages, que ce
        // gestionnaire ne connaît pas : on l'avertit, il décoche.
        if (etaitLie) this.v?.emit?.('lienSoleilDefait');
        console.log("🔁 Lumières réinitialisées.");
    }

    /** Ajoute les lumières à la scène et construit leurs aides visuelles. */
    finalizeLighting(scene) {
        scene.add(this.hemiLight);
        scene.add(this.dirLight);
        scene.add(this.dirLight.target);
        scene.dirLight = this.dirLight;
        this.dirLightHelper = this._creerHelperDirectionnel();
        this.shadowCameraHelper = new THREE.CameraHelper(this.dirLight.shadow.camera);
        this.helpers = [this.dirLightHelper, this.shadowCameraHelper];
    }

    /**
     * Montre les aides visuelles (directionnelle et caméra d'ombre), en les
     * refaisant si le helper n'est plus à l'échelle du modèle.
     */
    addHelpers() {
        // ⚠️ `DirectionalLightHelper` lit `light.target.matrixWorld` à sa
        // construction. Si la lumière n'est pas encore posée (panneau ouvert
        // pendant un chargement, ou avant `adjustLighting`), l'appel lève
        // « Cannot read properties of null (reading 'matrixWorld') » et le clic
        // sur l'outil ne fait RIEN. Sans lumière, il n'y a de toute façon aucun
        // témoin à montrer.
        if (!this.dirLight || !this.dirLight.target || !this.scene) return;

        // La taille du modèle peut être corrigée après la création du helper
        // (recalibrage à `tiles-load-end`) : on le refait s'il n'est plus à l'échelle.
        const voulue = Math.min(20, Math.max(1e-3, (this.maxDimension || 80) * 0.25));
        if (this.dirLightHelper && this.helpers?.length
            && Math.abs((this.dirLightHelper._tailleTegula ?? voulue) - voulue) > voulue * 0.05) {
            this.helpers.forEach((h) => { this.scene.remove(h); h.dispose?.(); });
            this.helpers = [];
        }
        if (!this.helpers || this.helpers.length === 0) {
            this.dirLightHelper = this._creerHelperDirectionnel();
            this.shadowCameraHelper = new THREE.CameraHelper(this.dirLight.shadow.camera);
            this.helpers = [this.dirLightHelper, this.shadowCameraHelper];
        }
        this.helpers.forEach(helper => {
            if (!this.scene.children.includes(helper)) this.scene.add(helper);
        });
        console.log("✅ Helpers ajoutés à la scène.");
    }

    clearHelpers() {
        if (!this.helpers || this.helpers.length === 0) {
            console.warn("⚠ Aucun helper à supprimer.");
            return;
        }
        this.helpers.forEach(helper => this.scene.remove(helper));
        this.helpers = [];
        console.log("❌ Helpers supprimés !");
    }

    /* ── Ombres portées, voir OmbresPortees.js ── */
    _sansOmbres() { return this.ombres._sansOmbres(); }
    _ombresVoulues() { return this.ombres._ombresVoulues(); }
    _enforcePointCloudShadowMode() { return this.ombres._enforcePointCloudShadowMode(); }
    _disableShadowsHard() { return this.ombres._disableShadowsHard(); }
    fitShadowCameraToModel() { return this.ombres.fitShadowCameraToModel(); }
    _tightenShadowFrustum() { return this.ombres._tightenShadowFrustum(); }
    _poserFlouOmbreMetres() { return this.ombres._poserFlouOmbreMetres(); }
    configureShadows(shadowConfig, preservePosition) { return this.ombres.configureShadows(shadowConfig, preservePosition); }
    definirResolutionOmbre(valeur) { return this.ombres.definirResolutionOmbre(valeur); }
    toggleShadows(btn) { return this.ombres.toggleShadows(btn); }

    /* ── Liaison au soleil, voir LiaisonSoleil.js ── */
    lierAuCiel(elevationDeg, azimutGeographique, couvertureNuageuse) { return this.liaisonSoleil.lierAuCiel(elevationDeg, azimutGeographique, couvertureNuageuse); }
    delierDuCiel() { return this.liaisonSoleil.delierDuCiel(); }

    /* ── Fenêtre Lumières, voir ui/PanneauLumieres.js ── */
    _majCurseursDirection(conteneur) { return this.panneau._majCurseursDirection(conteneur); }
    _refleterBoutonOmbres(btn) { return this.panneau._refleterBoutonOmbres(btn); }
    setupLightControls(container) { return this.panneau.setupLightControls(container); }
    initializeLightControls(container) { return this.panneau.initializeLightControls(container); }
    dispose() { this.panneau.dispose(); }

    /* ── Environnement, voir PersistanceEnvironnement.js ── */
    _appliquerEnvironnement(env) { restituerEnvironnement(this, env); }

    getHemiLight()      { return this.hemiLight; }
    getDirLight()       { return this.dirLight; }
    getlightHelpers()   { return this.helpers; }
}
