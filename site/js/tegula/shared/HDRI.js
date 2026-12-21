/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * ============================================================================
 *  HDRI.js , L'ÉCLAIRAGE D'ENVIRONNEMENT PAR IMAGE (HDRI) DES OBJETS
 *  Tegula , (c) 2026
 * ============================================================================
 *
 *  Pour les modèles `local` et non géoréférencés (objets de musée, mobilier,
 *  véhicules) : une image HDR équirectangulaire posée en `scene.environment`.
 *  Elle donne aux matières lisses (bronze, céramique émaillée, verre, métal)
 *  quelque chose à refléter, et un éclairage diffus plus riche que le dégradé à
 *  deux couleurs de l'hémisphérique.
 *
 *  ⚠️⚠️ L'INTENSITÉ SE MESURE CONTRE L'HÉMISPHÉRIQUE, jamais en valeur brute :
 *     les intensités de la scène sont calées à l'œil (de 2 à 14 selon le modèle),
 *     alors qu'une image HDR rend des radiances de l'ordre de 0,2 à 1. Brut,
 *     l'HDRI serait invisible. On le normalise donc, comme le ciel cuit : à 1,
 *     son éclairement sur une face tournée vers le haut égale celui de
 *     l'hémisphérique ; à 0,5 il en vaut la moitié.
 *
 *  ⚠️⚠️ LA TEXTURE D'UN RELEVÉ PORTE DÉJÀ SON ÉCLAIRAGE. Un éclairage d'image
 *     ajouté en plus compte deux fois la même lumière : c'est le piège déjà
 *     consigné pour l'hémisphérique. L'HDRI s'AJOUTE (l'hémisphérique n'est pas
 *     touchée : ses écrivains sont trop nombreux , réglage de taille, relecture,
 *     curseur, remise à zéro , pour la tenir réduite), donc l'intensité part
 *     BASSE, et c'est un réglage PERCEPTIF.
 *
 *  ⚠️ LE MOTEUR PRÉ-FILTRE TOUT SEUL , `PMREMGenerator` n'a pas à être appelé,
 *     sous le moteur unifié comme sous le classique (voir Environnement.js).
 *     Une seule implémentation, donc.
 *
 *  ⚠️ L'HDRI N'ÉCLAIRE PAS EN OCCULTANT : pas d'ombre portée, pas de creux
 *     assombris. La directionnelle garde les ombres, l'occlusion ambiante les
 *     creux. Ne pas attendre de l'HDRI ce qu'il ne sait pas faire.
 *
 *  ⚠️ PAS POUR LES MODÈLES GÉORÉFÉRENCÉS (ils ont leur ciel et son ambiance),
 *     NI POUR LES NUAGES DE POINTS (un point n'a pas de normale) NI LE BIM.
 *
 *  ⚠️ L'ENVIRONNEMENT EST UNE PROPRIÉTÉ DE LA SCÈNE , et `Tegula3D` est refait à
 *     chaque modèle : cette classe vit sur le viewer et libère ses textures à
 *     `dispose()`, appelé par `destroy()`.
 *
 *  ⚠️⚠️ SAUF SOUS UN MOTEUR DE RENDU GARDÉ (`params.moteurRenduPartage`) : les
 *     images chargées vivent alors avec le moteur de rendu et passent d'un modèle
 *     à l'autre. three.js crée, pour chaque NOUVELLE texture d'environnement, un
 *     générateur PMREM et sa cible de travail (768 × 1024, demi-flottants) qu'il
 *     ne libère qu'avec le moteur de rendu : recharger l'image à chaque modèle en
 *     laissait une de plus par ouverture. Elles sont libérées par
 *     `libererLesHDRIDuMoteur`, que la façade appelle avec le moteur de rendu.
 * ==========================================================================*/

import * as THREE from 'three';
import { RGBELoader } from 'three/examples/jsm/loaders/RGBELoader.js';

/**
 * Le catalogue. Les fichiers sont dans `site/public/hdri/` (CC0, Poly Haven,
 * voir `LISEZMOI.txt`). Les libellés sont dans les dictionnaires, sous
 * `reglages.hdri.<id>`.
 */
export const HDRI_CATALOGUE = Object.freeze([
    { id: 'studio-doux',      fichier: 'monochrome_studio_03_1k.hdr' },
    { id: 'studio-contraste', fichier: 'monochrome_studio_01_1k.hdr' },
    { id: 'salle-musee',      fichier: 'hall_of_mammals_1k.hdr' },
    { id: 'ciel-couvert',     fichier: 'kloofendal_overcast_1k.hdr' },
    { id: 'loft',             fichier: 'photo_studio_loft_hall_1k.hdr' },
    { id: 'ciel-clair',       fichier: 'kloofendal_43d_clear_puresky_1k.hdr' },
    { id: 'coucher-soleil',   fichier: 'venice_sunset_1k.hdr' },
    { id: 'studio-neutre',    fichier: 'photo_studio_01_1k.hdr' },
]);

export const HDRI_IDS = Object.freeze(HDRI_CATALOGUE.map((h) => h.id));

/** Plages des curseurs , une seule source pour le panneau et la restitution. */
export const HDRI_INTENSITE = Object.freeze({ min: 0, max: 5, pas: 0.05 });
export const HDRI_ROTATION  = Object.freeze({ min: 0, max: 360, pas: 1 });

/** L'image posee d'office pour un GLB PBR conserve : la plus neutre. */
export const HDRI_DEFAUT_PBR = 'studio-doux';
/** Intensité d'ouverture d'un GLB PBR : l'HDRI y est la lumière principale. */
export const HDRI_INTENSITE_PBR = 1;

/** Le fond : l'image elle-même derrière l'objet, floutée (0 = nette, 1 = très floue). */
/** Hémisphérique de référence quand aucune n'est exploitable (zéro ou absente). */
const HEMI_REFERENCE_DEFAUT = 2;

export const HDRI_FLOU = Object.freeze({ min: 0, max: 1, pas: 0.05 });

export const HDRI_DEFAUT = Object.freeze({ id: null, intensite: 0.5, rotation: 0, fond: false, flou: 0.5 });

const borne = (x, a, b) => Math.min(b, Math.max(a, x));

/**
 * Borne ce qui arrive de la base : un identifiant inconnu est ramené à
 * « aucun » (jamais écrit tel quel), une valeur hors plage est rabattue.
 */
export function hdriNormalise(o) {
    const sortie = { ...HDRI_DEFAUT };
    if (!o || typeof o !== 'object') return sortie;
    if (HDRI_IDS.includes(o.id)) sortie.id = o.id;
    if (Number.isFinite(+o.intensite)) sortie.intensite = borne(+o.intensite, HDRI_INTENSITE.min, HDRI_INTENSITE.max);
    if (Number.isFinite(+o.rotation))  sortie.rotation  = borne(+o.rotation, HDRI_ROTATION.min, HDRI_ROTATION.max);
    sortie.fond = o.fond === true || o.fond === 'true' || o.fond === '1';
    if (Number.isFinite(+o.flou)) sortie.flou = borne(+o.flou, HDRI_FLOU.min, HDRI_FLOU.max);
    return sortie;
}

const lum = (r, g, b) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

/**
 * La radiance moyenne de l'hémisphère supérieur, pondérée par le cosinus : celle
 * d'un ciel UNIFORME qui éclairerait une face tournée vers le haut comme l'image.
 * C'est la grandeur qui sert à caler l'image sur l'hémisphérique (la rotation
 * autour de la verticale n'y change rien).
 *
 * ⚠️ LA RANGÉE 0 EST LE ZÉNITH : un fichier Radiance range ses lignes de haut en
 *    bas, quel que soit le traitement du téléversement par le moteur.
 */
export function radianceUtile(tex) {
    const img = tex?.image;
    if (!img?.data || !img.width || !img.height) return 0;
    const { data, width, height } = img;
    const demi = data instanceof Uint16Array;
    const v = demi ? (i) => THREE.DataUtils.fromHalfFloat(data[i]) : (i) => data[i];
    let s = 0, w = 0;
    for (let y = 0; y < height / 2; y++) {
        const theta = Math.PI * (y + 0.5) / height;
        const poids = Math.cos(theta) * Math.sin(theta);
        let ligne = 0;
        for (let x = 0; x < width; x++) {
            const i = (y * width + x) * 4;
            ligne += lum(v(i), v(i + 1), v(i + 2));
        }
        s += poids * ligne / width;
        w += poids;
    }
    return w > 0 ? s / w : 0;
}

/** Clé des images HDRI rangées sur un moteur de rendu gardé. */
const CLE_HDRI_DU_MOTEUR = '__tegulaHDRI';

/**
 * Table des images rangées sur le moteur de rendu, s'il est gardé d'un modèle
 * à l'autre.
 *
 * @param {object} v  le viewer `Tegula3D`
 * @returns {Map<string, THREE.Texture>|null}  `null` sans moteur de rendu gardé
 */
function texturesDuMoteurGarde(v) {
    // ⚠️ `v.renderer` n'existe pas encore à la construction (le préchargement
    // part d'ici) : le moteur de rendu fourni par la façade est dans `params`.
    const r = v?.params?.moteurRenduPartage ? (v.renderer ?? v.params.renderer) : null;
    return r ? (r[CLE_HDRI_DU_MOTEUR] ??= new Map()) : null;
}

/**
 * Libère les images HDRI rangées sur un moteur de rendu gardé. Appelée par la
 * façade juste avant de libérer ce moteur de rendu.
 *
 * @param {object} renderer  moteur de rendu gardé
 */
export function libererLesHDRIDuMoteur(renderer) {
    const table = renderer?.[CLE_HDRI_DU_MOTEUR];
    if (!table) return;
    for (const t of table.values()) t.dispose?.();
    table.clear();
    delete renderer[CLE_HDRI_DU_MOTEUR];
}

export class GestionHDRI {
    /** @param {object} v le viewer `Tegula3D` */
    constructor(v) {
        this.v = v;
        this.etat = { ...HDRI_DEFAUT };
        this._cache = texturesDuMoteurGarde(v) ?? new Map();   // id -> THREE.Texture
        this._pose = null;            // la texture actuellement posée sur la scène
        this._seq = 0;                // une demande plus récente invalide les précédentes
        this._loader = null;
        this._detruit = false;
        this.erreur = null;

        this.prechargerDefautPbr();

        // Defaut d'un GLB PBR conserve, a la revelation du modele.
        v.on?.('modelReady', () => this.appliquerDefautPbr());

        // Prototype : ?hdri=<id>[&hdri_intensite=<n>][&hdri_rotation=<deg>]
        try {
            const p = new URLSearchParams(location.search);
            const id = p.get('hdri');
            if (id) {
                this.etat = hdriNormalise({
                    id,
                    intensite: p.get('hdri_intensite') ?? HDRI_DEFAUT.intensite,
                    rotation:  p.get('hdri_rotation')  ?? HDRI_DEFAUT.rotation,
                    fond:      p.get('hdri_fond'),
                    flou:      p.get('hdri_flou') ?? HDRI_DEFAUT.flou,
                });
                v.on?.('modelReady', () => this.appliquer());
            }
        } catch (_) { /* pas de location (test) */ }
    }

    get _scene() { return this.v?.getScene?.() ?? this.v?.scene ?? null; }

    /**
     * L'HDRI vaut-il pour ce modèle ? Ni géoréférencé (ciel), ni nuage de points,
     * ni BIM.
     */
    get disponible() {
        const mode = this.v?.params?.georefMode;
        const type = this.v?.ModelType ?? this.v?.params?.modelType;
        if (mode === 'global') return false;
        if (type === 'pointCloud' || type === 'bim') return false;
        return true;
    }

    /**
     * Précharge l'environnement par défaut d'un modèle PBR, en parallèle du
     * modèle. Appelé à la construction, puis par le chargeur d'un `.glb` nu
     * dès qu'il l'a classé PBR.
     *
     * ⚠️ PRÉCHARGÉ EN PARALLÈLE DU MODÈLE : demandé à la révélation, il arrivait
     *    après la première image , métaux ternes, puis changement d'aspect d'un
     *    coup. Le fichier fait 1,6 Mo, le coût est négligeable.
     */
    prechargerDefautPbr() {
        if (this.v?.params?.pbr && this.disponible) {
            this._charger(HDRI_DEFAUT_PBR).catch(() => {});
        }
    }

    /** Choisit un HDRI (`null` = aucun) et l'applique. */
    async choisir(id) {
        this.etat.id = HDRI_IDS.includes(id) ? id : null;
        await this.appliquer();
    }

    /** Intensité et rotation : de simples valeurs de scène, aucun rechargement. */
    regler({ intensite, rotation, fond, flou } = {}) {
        if (intensite != null) this.etat.intensite = borne(+intensite, HDRI_INTENSITE.min, HDRI_INTENSITE.max);
        if (rotation  != null) this.etat.rotation  = borne(+rotation,  HDRI_ROTATION.min,  HDRI_ROTATION.max);
        if (fond != null) this.etat.fond = !!fond;
        if (flou != null) this.etat.flou = borne(+flou, HDRI_FLOU.min, HDRI_FLOU.max);
        this._ecrireSurScene();
    }

    /**
     * Un GLB PBR conserve tel quel n'est juste qu'avec un environnement : ses
     * metaux et son verre n'ont rien a reflechir sous la seule hemispherique.
     *
     * ⚠️ UN CHOIX ENREGISTRE PRIME TOUJOURS, y compris « aucun » : `restituer`
     *    pose `_restitue`, et ce defaut ne s'applique que s'il n'est pas passe.
     *    Il ne s'ecrit pas non plus dans la base avant que le proprietaire
     *    enregistre : c'est un defaut d'ouverture, pas un reglage.
     */
    appliquerDefautPbr() {
        if (this._restitue || this.etat.id) return;
        if (!this.v?.params?.pbr || !this.disponible) return;
        // Studio doux, intensité 1, rotation 0, fond flouté à 0,50.
        this.etat = hdriNormalise({ ...HDRI_DEFAUT, id: HDRI_DEFAUT_PBR, intensite: HDRI_INTENSITE_PBR, rotation: 0, fond: true, flou: 0.5 });
        return this.appliquer();
    }

    /** Restitue un état enregistré (jamais n'importe quoi : il est borné). */
    restituer(o) {
        this._restitue = true;
        this.etat = hdriNormalise(o);
        return this.appliquer();
    }

    /** Ce qu'on enregistre : le CHOIX, rien de dérivé. */
    lire() { return { ...this.etat }; }

    reinitialiser() {
        this.etat = { ...HDRI_DEFAUT };
        return this.appliquer();
    }

    // ------------------------------------------------------------------ pose

    async appliquer() {
        const seq = ++this._seq;
        const scene = this._scene;
        if (!scene || this._detruit) return;

        if (!this.etat.id || !this.disponible) { this._retirer(); return; }

        let tex = this._cache.get(this.etat.id);
        if (!tex) {
            try {
                tex = await this._charger(this.etat.id);
            } catch (e) {
                this.erreur = String(e);
                return;
            }
            // Une demande plus récente est passée pendant le chargement.
            if (seq !== this._seq || this._detruit) return;
        }

        // ⚠️ LE CIEL CUIT PRIME s'il existait : il est déjà l'environnement.
        if (scene.environment?.userData?.tegulaCielEnv) return;

        if (scene.environment !== tex) {
            // Libère le dégradé de substitution des métaux s'il y en avait un,
            // c'est nous qui l'avions fabriqué.
            const ancien = scene.environment;
            scene.environment = tex;
            if (ancien?.userData?.tegulaEnvironnement) ancien.dispose?.();
        }
        this._pose = tex;
        this._ecrireSurScene();
    }

    _ecrireSurScene() {
        const scene = this._scene;
        if (!scene || !this._pose || scene.environment !== this._pose) return;
        scene.environmentIntensity = this._echelle() * this.etat.intensite;
        // ⚠️ La scène est Z-up, l'image équirectangulaire Y-up : on couche l'image
        //    de 90° autour de X (comme le ciel cuit), puis on la fait tourner autour
        //    de SON axe vertical , ordre XYZ, donc Ry s'applique avant Rx.
        scene.environmentRotation.set(Math.PI / 2, THREE.MathUtils.degToRad(this.etat.rotation), 0);
        this._ecrireFond(scene);
        this.v?.setLowPowerMode?.(false);
        this.v?._exitSuperLowAndWake?.('hdri');
        this.v?.requestRender?.();
    }

    /**
     * Le fond : l'image elle-même, floutée, à la place de l'aplat de couleur.
     *
     * ⚠️ ON MÉMORISE L'ANCIEN FOND avant de le remplacer, et on le rend tel quel :
     *    c'est la couleur de la fiche du modèle, jamais à recalculer ici. Le fond
     *    cartographique ou le ciel ont leur propre mécanisme et ne sont pas touchés
     *    (cette image ne vaut pas pour un modèle géoréférencé).
     */
    _ecrireFond(scene) {
        if (this.etat.fond && this._pose) {
            if (!this._fondMemorise) this._fondMemorise = { v: scene.background };
            scene.background = this._pose;
            scene.backgroundBlurriness = this.etat.flou;
            scene.backgroundIntensity = this._echelle() * this.etat.intensite;
            scene.backgroundRotation.set(Math.PI / 2, THREE.MathUtils.degToRad(this.etat.rotation), 0);
        } else {
            this._rendreFond(scene);
        }
    }

    _rendreFond(scene) {
        if (!scene || !this._fondMemorise) return;
        if (scene.background === this._pose) scene.background = this._fondMemorise.v;
        scene.backgroundBlurriness = 0;
        scene.backgroundIntensity = 1;
        scene.backgroundRotation.set(0, 0, 0);
        this._fondMemorise = null;
    }

    /**
     * Le facteur qui cale l'image sur l'hémisphérique : radiance d'un ciel uniforme
     * ÉGALE à celle que l'hémisphérique donne (intensité × couleur / π).
     *
     * ⚠️ Lu à chaque écriture, pas mémorisé : l'hémisphérique est recréée par
     *    `adjustLighting` et recalibrée sur la taille du modèle. Un curseur de la
     *    fenêtre Lumières bougé APRÈS ne se répercute qu'au réglage suivant.
     */
    _echelle() {
        const lumieres = this.v?.getLights?.() ?? this.v?.lights;
        const hemi = lumieres?.hemiLight;
        const Lm = this._pose?.userData?.tegulaLm;
        if (!hemi || !(Lm > 0)) return 1;
        // Un GLB PBR met l'hémisphérique à zéro : on cale alors sur celle d'origine.
        let ref = lumieres.hemiReference ?? hemi.intensity;
        // ⚠️ UNE HÉMISPHÉRIQUE À ZÉRO NE DOIT JAMAIS ÉTEINDRE L'HDRI : un
        //    `light_settings` enregistré sur un GLB PBR la porte à 0 (c'est le
        //    réglage voulu), et `hemiReference`, posé seulement par le calcul
        //    automatique, est alors absent. L'échelle valait 0, l'environnement
        //    s'éteignait au premier mouvement du curseur et la scène devenait noire.
        if (!(ref > 0.05)) ref = HEMI_REFERENCE_DEFAUT;
        const cible = Math.max(0, ref) * lum(hemi.color.r, hemi.color.g, hemi.color.b) / Math.PI;
        return cible / Lm;
    }

    _retirer() {
        const scene = this._scene;
        this._rendreFond(scene);
        if (scene && this._pose && scene.environment === this._pose) {
            scene.environment = null;
            scene.environmentIntensity = 1;
            scene.environmentRotation.set(0, 0, 0);
        }
        this._pose = null;
        // Un métal peut redemander son dégradé : les ajusteurs de matériau
        // (module aspect) le reposent.
        this.v?.materialManager?.reajusterPartout?.();
        this.v?._exitSuperLowAndWake?.('hdri');
        this.v?.requestRender?.();
    }

    _charger(id) {
        // Une seule requête par image, même si deux appelants la demandent.
        this._enCours ??= new Map();
        if (!this._enCours.has(id)) this._enCours.set(id, this._chargerReel(id).finally(() => this._enCours.delete(id)));
        return this._enCours.get(id);
    }

    async _chargerReel(id) {
        const entree = HDRI_CATALOGUE.find((h) => h.id === id);
        if (!entree) throw new Error(`HDRI inconnu : ${id}`);
        this._loader ??= new RGBELoader();
        const tex = await this._loader.loadAsync(`/hdri/${entree.fichier}`);
        tex.mapping = THREE.EquirectangularReflectionMapping;
        tex.userData.tegulaHDRI = true;
        tex.userData.tegulaLm = radianceUtile(tex);
        this._cache.set(id, tex);
        return tex;
    }

    dispose() {
        this._detruit = true;
        this._seq++;
        try {
            const scene = this._scene;
            this._rendreFond(scene);
            if (scene && this._pose && scene.environment === this._pose) {
                scene.environment = null;
                scene.environmentIntensity = 1;
                scene.environmentRotation.set(0, 0, 0);
            }
        } catch (_) { /* scène déjà vidée */ }
        // Sous un moteur de rendu gardé, les images restent au moteur de rendu
        // (voir l'en-tête) : on ne fait qu'oublier la référence.
        if (!this.v?.params?.moteurRenduPartage) {
            for (const t of this._cache.values()) t.dispose?.();
            this._cache.clear();
        }
        this._pose = null;
        this._loader = null;
    }
}
