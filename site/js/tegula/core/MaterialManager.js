/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * ============================================================================
 *  TegulaMaterialManager.js – Gestion des matériaux des tuiles 3D
 *  Tegula – (c) 2025
 * ============================================================================
 *
 *  Rôle :
 *  ------
 *   - Détecter si un mesh est un nuage de points ou un mesh de surface.
 *   - Appliquer le matériau adapté à chaque tuile chargée : nuage de points
 *     (Gaussian splatting), Hillshade, ou PBR standard.
 *   - Convertir les matériaux unlit en MeshStandardMaterial pour l'éclairage.
 *   - Restaurer les matériaux originaux lors d'un rechargement.
 *   - Passer sur chaque tuile les AJUSTEURS inscrits par les modules (aspect
 *     de la matière : modules/aspect.js), qui écrivent en place.
 *
 *  Contenu :
 *  ---------
 *   - class TegulaMaterialManager
 *       • constructor(viewer)
 *       • isPointCloudObject(child) → boolean
 *           Détecte les nuages de points (Points natifs ou heuristique géométrie).
 *       • updateTileMaterial(mesh)
 *           Applique le matériau approprié sur un mesh de tuile chargée.
 *       • refreshAllTileMaterials()
 *           Réapplique updateTileMaterial sur toutes les tuiles chargées.
 *       • ajouterAjusteur(nom, fn), reajusterPartout()
 *           Les ajusteurs des modules, passés sur chaque tuile qui reprend son
 *           matériau d'origine, ou partout sur demande.
 *       • restoreOriginalMaterials()
 *           Restaure les matériaux sauvegardés dans mesh.userData.originalMaterial.
 *       • _litifyMaterial(old) → material
 *           Convertit un matériau unlit en MeshStandardMaterial éclairé.
 *
 *  Dépendances :
 *  -------------
 *   - Three.js
 *   - la chaîne des décideurs de matériau (core/DecideursMateriau.js)
 *
 *  Auteur :
 *   Olivier Bigot – Tegula
 *
 *  Licence : Mozilla Public License 2.0 (MPL-2.0), voir le fichier LICENSE.
 * ============================================================================
 */

import * as THREE from 'three';
import { materiauDecide, materiauDeDecideur } from './DecideursMateriau.js';

import { isPointCloudTile, assurerNormales } from '../shared/Utils.js';
import { copierLaTrame } from './Fondu.js';

export class TegulaMaterialManager {
    /**
     * @param {object} viewer - instance Tegula3D
     */
    constructor(viewer) {
        this.v = viewer;
    }

    isPointCloudObject(child) {
        if (!child) return false;
        if (isPointCloudTile(child)) return true;

        if (child.userData?.tile?.content && typeof child.userData.tile.content.pointsLength === 'number') {
            return true;
        }

        const g = child.geometry;
        if (!g || !g.attributes) return false;

        const pos = g.attributes.position || g.attributes.POSITION;
        if (!pos) return false;

        const hasIndex = !!g.index;
        const hasNormals = !!g.attributes.normal || !!g.attributes.NORMAL;
        const hasUV = !!g.attributes.uv || !!g.attributes.UV;
        const hasColor =
            !!g.attributes.color || !!g.attributes.COLOR_0 ||
            !!g.attributes.RGB || !!g.attributes.rgba || !!g.attributes.Intensity;

        const vertCount = pos.count;

        if (!hasIndex && !hasUV && !hasNormals && vertCount > 5000) return true;

        if (this.v.ModelType === 'pointCloud' && vertCount > 5000 && hasColor && !hasUV) return true;

        return false;
    }

    updateTileMaterial(mesh) {
        const v = this.v;

        // ── 1) Point cloud → délégué à TegulaPointCloudManager ──────────────
        // isPointCloudObject teste déjà isPointCloudTile en premier.
        if (this.isPointCloudObject(mesh)) {
            this.v.pointCloudManager?.applyMaterial(mesh);
            return;
        }

        // ── 2) Non-mesh : ignorer ──────────────────────────────────────────
        if (!mesh.isMesh) return;

        // ── 3) Pipeline Mesh normal ────────────────────────────────────────
        if (Array.isArray(mesh.material)) {
            mesh.material = mesh.material.map(m => this._litifyMaterial(m));
        } else {
            mesh.material = this._litifyMaterial(mesh.material);
        }

        // ⚠️ Ne jamais mémoriser comme matériau d'origine un matériau posé par
        // un décideur (mode d'affichage, ombrage) : l'extinction ne rendrait
        // plus rien. Les modes se reconnaissent à `userData.modeAffichage`, les
        // autres décideurs par leur `reconnait`.
        if (!mesh.userData.originalMaterial
            && !mesh.material.isShaderMaterial
            && !mesh.material.userData?.modeAffichage
            && !materiauDeDecideur(mesh.material)) {
            mesh.userData.originalMaterial = mesh.material;
        }

        // Un décideur actif (mode d'affichage, ombrage) remplace le matériau
        // d'origine : voir la chaîne inscrite en tête de ce fichier.
        const materiau = materiauDecide(v, mesh);
        if (materiau) {
            mesh.material = materiau;
            assurerNormales(mesh);
            return;
        }

        // ⚠️⚠️ ON REND L'ORIGINAL TEL QUEL , sans clone.
        //
        // Le clone n'existait que pour laisser `applyMetallicMaterial` écrire
        // sur une copie sans toucher l'original. Ce chemin , le champ
        // `Model3D.metallic` , est RETIRÉ : un seul modèle du catalogue le
        // portait, et les réglages de matière se posent désormais depuis le
        // panneau Réglages, en écrivant EN PLACE sur les matériaux existants.
        //
        // ⚠️⚠️ NE PAS LE RÉTABLIR POUR EXPOSER UN RÉGLAGE DE MATIÈRE. Sous le
        // moteur unifié, un `NodeMaterial` neuf fait construire un graphe et
        // compiler un PIPELINE : le défaut a été mesuré sur le cadran de
        // l'ombrage , 76 ms par mouvement de curseur, ramenés à 0,5 ms par un
        // matériau partagé , et il vaudrait ici pour 5 581 tuiles sur
        // « molin-high » et 15 327 sur « peugeot ». Un curseur de rugosité
        // écrit donc sur les matériaux EXISTANTS ; il n'en fabrique aucun.
        //
        // ⚠️ ET PAS DE `needsUpdate` : reposer un matériau déjà compilé ne
        // demande aucune recompilation ; sous le moteur unifié ce drapeau
        // incrémente `material.version`, ce que le `RenderObject` compare pour
        // décider de reconstruire son graphe. Écrire `material.roughness` en
        // place, elle, ne l'incrémente pas , c'est ce qui rend le curseur
        // abordable.
        if (mesh.userData.originalMaterial) {
            mesh.material = mesh.userData.originalMaterial;
            // Les tuiles qui ARRIVENT reçoivent les réglages courants des
            // ajusteurs (aspect de la matière), sans quoi le modèle se
            // panacherait au fil du chargement.
            this._ajuster(mesh);
        }
    }

    /* ======================================================================
     *  AJUSTEURS , ce que les modules réécrivent sur le matériau d'une tuile
     * ====================================================================== */

    /**
     * Inscrit un ajusteur, appelé sur chaque maillage qui reprend son
     * matériau d'origine (tuile qui arrive, retour d'un mode d'affichage) et
     * par `reajusterPartout`. Une seconde inscription du même nom la remplace.
     *
     * ⚠️ Un ajusteur écrit EN PLACE sur les matériaux existants (des uniformes),
     * jamais un matériau neuf : sous le moteur unifié, un `NodeMaterial` neuf
     * fait compiler un pipeline par tuile.
     *
     * @param {string}   nom
     * @param {Function} fn  `(mesh) => void`
     */
    ajouterAjusteur(nom, fn) {
        this._ajusteurs = (this._ajusteurs || []).filter((a) => a.nom !== nom);
        this._ajusteurs.push({ nom, fn });
    }

    /** Passe les ajusteurs inscrits sur un maillage. */
    _ajuster(mesh) {
        for (const a of this._ajusteurs || []) a.fn(mesh);
    }

    /**
     * Repasse les ajusteurs sur toutes les tuiles chargées (hors nuages), puis
     * demande un rendu.
     *
     * ⚠️ ELLE NE PASSE PAS PAR `refreshAllTileMaterials`, qui coûte 16,2 ms à
     *    elle seule , du parcours JavaScript pur, identique sur les deux
     *    moteurs. Ici on n'écrit que des uniformes, sans reposer aucun matériau.
     */
    reajusterPartout() {
        this.v?.tilesRenderer?.forEachLoadedModel?.((scene) => {
            scene.traverse((o) => {
                if (o.isMesh && o.material && !this.isPointCloudObject(o)) {
                    this._ajuster(o);
                }
            });
        });
        this.v?.requestRender?.();
    }

    refreshAllTileMaterials() {
        this.v.tilesRenderer?.forEachLoadedModel?.((scene) => {
            scene.traverse((child) => this.updateTileMaterial(child));
        });
    }

    restoreOriginalMaterials() {
        this.v.tilesRenderer?.forEachLoadedModel?.((scene) => {
            scene.traverse((child) => {
                if (child.isMesh && child.userData.originalMaterial) {
                    const base = child.userData.originalMaterial;
                    // `clone` ignore les nœuds : on lui rend la trame du fondu.
                    const copier = (m) => {
                        const copie = m.clone();
                        copierLaTrame(m, copie);
                        return copie;
                    };
                    child.material = Array.isArray(base) ? base.map(copier) : copier(base);
                    child.material.needsUpdate = true;
                }
            });
        });
    }

    _litifyMaterial(old) {
        if (!old) return old;

        const isUnlit =
            old instanceof THREE.MeshBasicMaterial ||
            old.userData?.gltfExtensions?.KHR_materials_unlit;

        if (!isUnlit) return old;

        const m = new THREE.MeshStandardMaterial({
            color: (old.color && old.color.isColor) ? old.color.clone() : new THREE.Color(0xffffff),
            map: old.map || null,
            alphaMap: old.alphaMap || null,
            normalMap: old.normalMap || null,
            roughnessMap: old.roughnessMap || null,
            metalnessMap: old.metalnessMap || null,
            envMap: old.envMap || null,
            transparent: !!old.transparent,
            opacity: (typeof old.opacity === 'number') ? old.opacity : 1.0,
            metalness: (typeof old.metalness === 'number') ? old.metalness : 0.0,
            roughness: (typeof old.roughness === 'number') ? old.roughness : 1.0,
            vertexColors: !!old.vertexColors
        });

        if (old.side != null) m.side = old.side;

        if (m.userData == null) m.userData = {};
        if (m.userData.gltfExtensions == null) m.userData.gltfExtensions = {};
        delete m.userData.gltfExtensions.KHR_materials_unlit;

        m.needsUpdate = true;
        old.dispose?.();

        return m;
    }

}
