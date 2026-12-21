/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * ============================================================================
 *  LiaisonSoleil.js , l'éclairage lié à la position du soleil du ciel
 * ============================================================================
 *
 *  Rôle : orienter, teinter et doser les deux lumières d'après la hauteur et
 *  l'azimut du soleil (ou de la lune) et la couverture nuageuse, puis rendre
 *  l'éclairage d'avant au décrochage.
 *
 *  L'état (`dirLight`, `hemiLight`, l'instantané `_avantLien`) appartient au
 *  `TegulaLightsManager` reçu au constructeur, rangé dans `this.m` :
 *  l'enregistrement et « Réinit. » l'y lisent.
 *
 *  Dépendances : three, shared/Soleil.js (le calcul), shared/Eclairage.js,
 *  shared/Utils.js.
 * ============================================================================
 */

import * as THREE from 'three';
import { poserOmbrePortee, lireOmbrePortee } from '../shared/Utils.js';
import { transmittanceAtmospherique, facteurLumiereCiel, facteursNuages,
         diffusHorizontalRelatif, RAPPORT_DIFFUS_DIRECT_ZENITH } from '../shared/Soleil.js';
import { directionDepuisAzimutElevation } from '../shared/Eclairage.js';

/**
 * Part du réglage « plein soleil » que reçoit un modèle éclairé par la lune.
 *
 * ⚠️ VALEUR PUREMENT PERCEPTIVE, à juger à l'œil et non par le calcul. Le rapport
 * physique est de l'ordre de 1/400 000 : au barème réel, la nuit serait un écran
 * noir. Les signaux qui disent la nuit sont ailleurs (teinte froide, ciel noir,
 * ombres franches d'une source unique).
 *
 * ⚠️ NE SE RÈGLE PAS SEULE : elle va avec le plancher de nuit de
 * `facteurLumiereCiel`. Le RAPPORT lune/ambiante fait le MODELÉ (proche de 1, la
 * scène est éclairée mais sans aucun relief) ; le NIVEAU ABSOLU fait la
 * lisibilité, et ne se déduit d'aucun rapport.
 */
const _CLAIR_DE_LUNE = 0.40;
/**
 * Le ciel visible suit l'adaptation d'exposition des modèles, sauf `?ciel_expo=0`.
 * La regex cherche ce paramètre dans la chaîne de requête.
 */
const _CIEL_EXPO_LIE = !/[?&]ciel_expo=0/.test(typeof location !== 'undefined' ? location.search : '');
/** Albédo moyen du sol : part de l'éclairement qu'il renvoie vers les faces à l'ombre. */
const _ALBEDO_SOL = 0.25;
/**
 * `?soleil_phys=0` : direct et diffus suivent chacun leur courbe à partir des
 * intensités du propriétaire, sans répartition physique. La regex cherche ce
 * paramètre dans la chaîne de requête.
 */
const _SOLEIL_ANCIEN = typeof location !== 'undefined' && /[?&]soleil_phys=0/.test(location.search);

export class LiaisonSoleil {

    /** @param {object} gestionnaire  le `TegulaLightsManager` qui détient les lumières */
    constructor(gestionnaire) {
        this.m = gestionnaire;
    }

    /**
     * Instantané de l'éclairage pris à la première liaison seulement
     * (position, couleurs, ombres, intensités de référence).
     */
    _memoriserAvantLien() {
        // ⚠️ INSTANTANÉ PRIS À LA PREMIÈRE LIAISON, et à elle seule : les appels
        // suivants viennent des curseurs de soleil, qui doivent affiner la
        // liaison, pas redéfinir le point de retour.
        //
        // On ne se sert PAS de `initialState`, qu'emploie « Réinit. » : il porte
        // l'état du CHARGEMENT du modèle et effacerait les réglages faits à la
        // main depuis. Décocher la case doit rendre l'éclairage tel qu'il était
        // juste avant de la cocher.
        if (!this.m._avantLien) {
            this.m._avantLien = {
                position:   this.m.dirLight.position.clone(),
                couleurDir: this.m.dirLight.color.clone(),
                visible:    this.m.dirLight.visible,
                // ⚠️ L'INTENTION, pas le drapeau : sous le moteur unifié
                //    `castShadow` vaut toujours vrai. Voir `lireOmbrePortee`.
                castShadow: lireOmbrePortee(this.m.dirLight, this.m.renderer),
                couleurCiel: this.m.hemiLight.color.clone(),
                couleurSol:  this.m.hemiLight.groundColor.clone(),
                // Intensités : elles servent de RÉFÉRENCE « plein soleil »
                // pendant la liaison, et de point de retour au décrochage.
                // ⚠️ UNE RÉFÉRENCE PRESQUE NULLE NE PEUT PAS SERVIR DE « PLEIN
                //    SOLEIL » : toute la courbe d'intensité en dépend, le soleil lié
                //    n'éclairerait rien et ne projetterait aucune ombre. Une telle
                //    valeur peut être enregistrée en base (intensité déjà modulée
                //    par le soleil) : sous 0,5, on retombe sur l'intensité
                //    automatique de la taille du modèle.
                intensiteDir:  this.m.dirLight.intensity >= 0.5
                    ? this.m.dirLight.intensity
                    : Math.log10((this.m.maxDimension || 1) + 1) * 6.5,
                intensiteCiel: this.m.hemiLight.intensity,
                rayonOmbre:    this.m.dirLight.shadow?.radius,
            };
        }
    }

    /**
     * Pose la direction, les couleurs et la visibilité de la directionnelle.
     * `azimutAstre` / `elevationAstre` sont ceux de l'astre qui éclaire (lune la nuit).
     */
    _poserDirectionEtCouleurs(elevationDeg, azimutAstre, elevationAstre, nuit) {
        const centre = this.m.dirLight.target?.position?.clone() || new THREE.Vector3();
        const base = this.m.maxDimension || 1;
        const distance = THREE.MathUtils.clamp(base * 2, 0.2, 1000);

        // ⚠️ Repère de SCÈNE : X = est, Y = nord, Z = haut, et non le repère Y-up
        // du ciel de Three.js. La formule est partagée avec l'ombrage de terrain et
        // la direction par défaut.
        const dir = new THREE.Vector3(...directionDepuisAzimutElevation(azimutAstre, elevationAstre));
        this.m.dirLight.position.copy(centre).addScaledVector(dir, distance);

        // `t` vaut 0 à l'horizon et 1 au-dessus de 30° : au-delà, la couleur ne
        // bouge plus, la traversée d'atmosphère variant peu.
        const t = THREE.MathUtils.clamp(elevationDeg / 30, 0, 1);
        if (nuit) {
            // Bleu froid : une convention de représentation, pas une mesure. Le
            // clair de lune est une lumière solaire réfléchie, à peine plus froide
            // que le jour ; nos yeux la voient bleue parce qu'en très faible
            // lumière les bâtonnets, insensibles au rouge, prennent le relais
            // (effet Purkinje). On restitue la perception.
            this.m.dirLight.color.set(0x9fb4d8);
            this.m.hemiLight.color.set(0x6a7f9e);
        } else {
            const chaud = new THREE.Color(0xffb066);   // soleil rasant
            const blanc = new THREE.Color(0xfff4e6);   // plein jour, très légèrement chaud
            this.m.dirLight.color.copy(chaud).lerp(blanc, t);

            const cielBas  = new THREE.Color(0xd8b48a);
            const cielHaut = new THREE.Color(0xcfdde4);
            this.m.hemiLight.color.copy(cielBas).lerp(cielHaut, t);
        }

        // ⚠️ LA DIRECTIONNELLE RESTE ALLUMÉE SOUS L'HORIZON : elle y porte la
        // LUNE, qui éclaire d'en haut puisqu'on a retourné la direction.
        this.m.dirLight.visible = true;
    }

    /**
     * Répartition direct / diffus, adaptation de l'œil et rebond du sol.
     * @returns {{intensiteDir:number, diffusClair:number, gain:number, rebond:number|null, ancienDiffus:number}}
     */
    _repartirIntensites(elevationDeg, elevationAstre, nuit, n, ref) {
        // ── Répartition direct / diffus ───────────────────────────────────
        //
        // ⚠️ DE JOUR, LA RÉPARTITION EST PHYSIQUE (`?soleil_phys=0` la coupe). Un
        //    réglage à l'œil porte couramment un rapport diffus/direct de 0,4 à
        //    2,5, quand un ciel clair de midi en donne 0,09 : l'ambiante écraserait
        //    le soleil et il n'y aurait plus d'ombres portées, surtout soleil bas.
        //    On garde le NIVEAU du propriétaire (l'éclairement à 45° de hauteur)
        //    et l'on en refait la RÉPARTITION d'après Liu et Jordan. Le soleil bas
        //    est alors réellement plus sombre. Au crépuscule et la nuit, la courbe
        //    de `facteurLumiereCiel` prend la main : un écran noir se lit comme
        //    une panne.
        let intensiteDir, diffusClair, gain = 1, rebond = null;
        const ancienDiffus = ref.intensiteCiel * facteurLumiereCiel(elevationDeg);
        if (!nuit && !_SOLEIL_ANCIEN) {
            // `ancienne45` est ce que reçoit à 45° une face tournée vers le soleil
            // avec les intensités du propriétaire : c'est elle qui brûle d'abord,
            // et la répartition physique est calée pour lui rendre ce niveau.
            const ancienne45 = ref.intensiteDir * transmittanceAtmospherique(45)
                             + ref.intensiteCiel * facteurLumiereCiel(45);
            const unitaire45 = transmittanceAtmospherique(45)
                             + RAPPORT_DIFFUS_DIRECT_ZENITH * diffusHorizontalRelatif(45);
            const S = ancienne45 / unitaire45;   // direct normal « plein soleil » équivalent
            intensiteDir = S * transmittanceAtmospherique(elevationDeg);
            const phys = S * RAPPORT_DIFFUS_DIRECT_ZENITH * diffusHorizontalRelatif(elevationDeg);
            // Dans les trois derniers degrés, raccord vers la courbe de crépuscule,
            // pour que la nuit ne commence pas par un saut de l'ambiante.
            const w = Math.pow(THREE.MathUtils.clamp(1 - elevationDeg / 3, 0, 1), 2);
            diffusClair = Math.max(phys, w * ancienDiffus);

            // ── Adaptation de l'œil ───────────────────────────────────────
            // ⚠️ LE VIEWER N'A PAS D'EXPOSITION AUTOMATIQUE, et la répartition
            // physique seule rend la scène trop sombre dès que le soleil n'est
            // plus au plus haut ou que le ciel se couvre. L'œil s'adapte : on
            // relève les DEUX lumières d'un même gain, qui garde le rapport
            // direct/diffus, donc les ombres, et ne change que le niveau.
            // Gain = (Eref / E) puissance 0,85, E étant l'éclairement horizontal
            // et Eref celui d'un ciel clair à 45° (compensation partielle). Une
            // face au soleil est tenue sous 1,5 fois `ancienne45`, et le gain
            // reste entre 1 et 4.
            const sinH = Math.sin(elevationDeg * Math.PI / 180);
            const directH = intensiteDir * n.direct * sinH;
            const ciel = diffusClair * n.diffus;
            const E = directH + ciel;
            const Eref = S * (transmittanceAtmospherique(45) * Math.SQRT1_2
                            + RAPPORT_DIFFUS_DIRECT_ZENITH * diffusHorizontalRelatif(45));
            const face = intensiteDir * n.direct + ciel;
            if (E > 1e-6 && face > 1e-6) {
                gain = THREE.MathUtils.clamp(
                    Math.min(Math.pow(Eref / E, 0.85), 1.5 * ancienne45 / face), 1, 4);
            }
            // ── Rebond du sol ─────────────────────────────────────────────
            // Une face à l'ombre ne reçoit pas que le ciel : le sol, éclairé,
            // lui renvoie une part de ce qu'il reçoit. Dans une HemisphereLight,
            // une face verticale prend moitié ciel, moitié couleur du sol : on
            // règle donc la couleur du sol pour qu'elle porte ce rebond, qui suit
            // l'éclairement TOTAL et non le seul diffus. `rebond` est borné entre
            // 0,3 et 3.
            if (ciel > 1e-6 && ref.couleurSol) rebond = THREE.MathUtils.clamp(_ALBEDO_SOL * E / ciel, 0.3, 3);
        } else {
            intensiteDir = ref.intensiteDir * transmittanceAtmospherique(elevationAstre);
            diffusClair = ancienDiffus;
        }
        return { intensiteDir, diffusClair, gain, rebond, ancienDiffus };
    }

    /**
     * Aligne l'éclairage sur le soleil du ciel.
     *
     * L'AZIMUT ATTENDU EST LE GÉOGRAPHIQUE, mesuré depuis le nord vers l'est, et
     * PAS celui du ciel, dont le zéro pointe le sud (voir `azimutCiel` dans
     * Soleil.js). L'appelant convertit. Confondre les deux ferait porter l'ombre à
     * l'opposé du halo.
     *
     * ⚠️ OPT-IN, ET C'EST DÉLIBÉRÉ. Les `light_settings` sont calés à l'œil,
     * modèle par modèle : piloter l'éclairage depuis le ciel par défaut les
     * écraserait en silence. La liaison n'a lieu qu'à la demande (case du panneau
     * Réglages, ou choix enregistré avec le modèle), et « Réinit. » la défait.
     *
     * Le SOLEIL BAS RÉCHAUFFE ET AFFAIBLIT la lumière : l'épaisseur d'atmosphère
     * traversée diffuse le bleu et ne laisse passer que les grandes longueurs
     * d'onde.
     *
     * @param {number} elevationDeg        hauteur du soleil, négative la nuit
     * @param {number} azimutGeographique  en degrés, depuis le nord vers l'est
     * @param {number} [couvertureNuageuse] de 0 (dégagé) à 1 (couvert)
     */
    lierAuCiel(elevationDeg, azimutGeographique, couvertureNuageuse = 0) {
        if (!this.m.dirLight || !this.m.hemiLight) return;

        this._memoriserAvantLien();

        // ── Quel astre éclaire ? ───────────────────────────────────────────
        //
        // Sous l'horizon, on passe à un éclairage LUNAIRE plutôt que d'éteindre.
        // Sa position n'est pas inventée : à la PLEINE LUNE, la lune est
        // exactement à l'opposé du soleil, donc elle se lève quand il se couche
        // et culmine à minuit. Il suffit de retourner la direction du soleil.
        //
        // C'est aussi ce qui rend le crépuscule continu : au moment où le
        // soleil touche l'horizon, la lune y est également, et l'atténuation
        // atmosphérique s'applique à elle comme à lui.
        //
        // La triche porte sur la seule INTENSITÉ, voir `_CLAIR_DE_LUNE`.
        const nuit = elevationDeg <= 0;
        const elevationAstre = nuit ? -elevationDeg : elevationDeg;
        const azimutAstre    = nuit ? azimutGeographique + 180 : azimutGeographique;

        this._poserDirectionEtCouleurs(elevationDeg, azimutAstre, elevationAstre, nuit);

        // ── Intensité : c'est elle qui rend l'heure lisible ────────────────
        //
        // La seule DIRECTION ne suffit pas : l'ombre s'allongerait, mais la scène
        // resterait en plein jour.
        //
        // ⚠️ LES DEUX LUMIÈRES NE SUIVENT PAS LA MÊME COURBE, et leur donner la
        // même éteindrait la scène dès que le soleil s'abaisse : quand le direct
        // s'effondre, c'est justement le ciel qui éclaire seul. Voir `Soleil.js`.
        //
        // Les intensités relevées à la première liaison (réglage de l'utilisateur
        // ou `light_settings`) servent de référence de niveau.
        // `elevationAstre` et non `elevationDeg` pour le direct : la nuit, c'est la
        // hauteur de la LUNE qui décide.
        //
        // Les nuages se surajoutent : ils coupent le direct et renforcent le
        // diffus, indépendamment de l'heure. C'est ce RAPPORT, et non le seul
        // niveau, qui distingue un temps gris d'un crépuscule.
        const n = facteursNuages(couvertureNuageuse);
        const ref = this.m._avantLien;
        const { intensiteDir, diffusClair, gain, rebond, ancienDiffus } =
            this._repartirIntensites(elevationDeg, elevationAstre, nuit, n, ref);
        this.m.dirLight.intensity = intensiteDir
            * (nuit ? _CLAIR_DE_LUNE : 1)
            * n.direct * gain;
        // Plancher d'ambiante : une face à l'ombre garde au moins 55 % de l'ambiante
        // calée par le propriétaire, sans quoi un modèle sombre devient illisible
        // hors du soleil. Pas de plancher la nuit ni sous `?soleil_phys=0`.
        const hemiBase = (nuit || _SOLEIL_ANCIEN)
            ? diffusClair * n.diffus * gain
            : Math.max(diffusClair * n.diffus * gain, 0.55 * ancienDiffus * n.diffus);
        // Le ciel suit la même adaptation que les modèles, en plus doux (racine du
        // gain, plafonnée à 1,8).
        this.m.v?.sceneManager?.setExpositionCiel?.(
            _CIEL_EXPO_LIE ? Math.min(Math.sqrt(gain), 1.8) : 1);
        if (ref.couleurSol) {
            if (rebond != null) {
                // Teinte du sol ramenée à une luminance unité (coefficients Rec. 709) :
                // l'intensité vient de `rebond`.
                const c = ref.couleurSol, lum = Math.max(0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b, 1e-3);
                this.m.hemiLight.groundColor.copy(c).multiplyScalar(rebond / lum);
            } else {
                this.m.hemiLight.groundColor.copy(ref.couleurSol);
            }
        }
        // ⚠️ LE CIEL CUIT REMPLACE UNE PART DE L'HÉMISPHÉRIQUE, il ne s'y ajoute
        //    pas : les deux éclaireraient une fois et demie. `regler` lui donne le
        //    niveau à reproduire (celui qu'aurait eu l'hémisphérique seul).
        const cielEnv = this.m.v?.sceneManager?.cielEnv;
        this.m.hemiLight.intensity = hemiBase * (1 - (cielEnv?.partRetiree ?? 0));
        cielEnv?.regler({ hemiBase, hemi: this.m.hemiLight });
        this.m._rayonOmbreBase = n.flouOmbre;
        if (this.m.dirLight.shadow) this.m.dirLight.shadow.radius = n.flouOmbre;
        this.m._poserFlouOmbreMetres();

        // La lumière a bougé : la carte d'ombre doit être régénérée, sans quoi
        // elle reste celle du soleil précédent. Voir le bloc « Ombres » de
        // `RenderLoop.js`.
        //
        // ⚠️ SURTOUT PAS `configureShadows` NI `_configureShadowQuality` ICI, ni
        // dans `delierDuCiel` : ces méthodes courent à CHAQUE événement `input`
        // d'un curseur, et sous WebGL les deux détruisent la carte pour la
        // réallouer, ce qui fait disparaître le modèle. Un simple dégel suffit : la
        // boucle rafraîchit à son rythme et y resserre le tronc d'ombre.
        if (this.m.v?._shadowCtl) this.m.v._shadowCtl.lightMoved = true;

        // ⚠️ APPEL DIRECT aux aides visuelles : un appel optionnel `?.()` à une
        // méthode absente avalerait la faute en silence et les aides garderaient
        // leur ancienne position.
        if (this.m.dirLightHelper)     this.m.dirLightHelper.update();
        if (this.m.shadowCameraHelper) this.m.shadowCameraHelper.update();
        this.m._majCurseursDirection();
        this.m._hemisphereChangee();
    }

    /**
     * Défait la liaison et rend l'éclairage tel qu'il était juste avant
     * (`_avantLien`). Sans liaison en cours, ne fait rien.
     */
    delierDuCiel() {
        const a = this.m._avantLien;
        if (!a || !this.m.dirLight || !this.m.hemiLight) return;
        this.m.dirLight.position.copy(a.position);
        this.m.dirLight.color.copy(a.couleurDir);
        this.m.v?.sceneManager?.setExpositionCiel?.(1);
        // Sans liaison au soleil, plus de ciel d'ambiance : l'hémisphérique est rendue
        // entière, et la cubemap retirée (le choix de l'utilisateur est conservé).
        this.m.v?.sceneManager?.cielEnv?.suspendre();
        this.m.dirLight.visible    = a.visible;
        poserOmbrePortee(this.m.dirLight, a.castShadow, this.m.renderer);
        this.m.hemiLight.color.copy(a.couleurCiel);
        if (a.couleurSol) this.m.hemiLight.groundColor.copy(a.couleurSol);
        this.m.dirLight.intensity  = a.intensiteDir;
        this.m.hemiLight.intensity = a.intensiteCiel;
        if (this.m.dirLight.shadow && a.rayonOmbre != null) this.m.dirLight.shadow.radius = a.rayonOmbre;
        if (this.m.v?._shadowCtl) this.m.v._shadowCtl.lightMoved = true;
        this.m._avantLien = null;
        // Mêmes précautions qu'à la fin de `lierAuCiel` : aides rafraîchies par
        // appel direct, aucune reconfiguration de la carte d'ombre.
        if (this.m.dirLightHelper)     this.m.dirLightHelper.update();
        if (this.m.shadowCameraHelper) this.m.shadowCameraHelper.update();
        this.m._majCurseursDirection();
        this.m._hemisphereChangee();
    }
}
