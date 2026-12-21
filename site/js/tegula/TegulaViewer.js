/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * ============================================================================
 *  TegulaViewer.js , l'entrée publique du viewer : un élément, un modèle
 *  Tegula , (c) 2026
 * ============================================================================
 *
 *  Rôle : `TegulaViewer`, la façade du moteur. `new TegulaViewer(élément)`,
 *  puis `charger(descripteur, complements)` ouvre un modèle et rend le moteur
 *  (`Tegula3D`) ; `dispose()` le libère.
 *
 *  Le descripteur est décrit dans `core/DescripteurModele.js`. Les compléments
 *  sont des paramètres du moteur que le cœur ne connaît pas (le produit y passe
 *  ses POI, ses licences, son moteur de rendu préparé…).
 *
 *  ⚠️ LE MOTEUR EST RECRÉÉ À CHAQUE MODÈLE, LE MOTEUR DE RENDU NON : un moteur
 *  de rendu passé dans les compléments (`renderer`) appartient à la façade,
 *  qui le garde d'un modèle à l'autre. Il évite de redemander une connexion
 *  WebGPU à chaque modèle (la demande peut échouer sur un GPU encore occupé, et
 *  le viewer retombe alors en WebGL) et garde les pipelines déjà compilés.
 *  `Tegula3D` ne le libère pas (paramètre `moteurRenduPartage`) ; la façade le
 *  libère dans `dispose()` ou `libererMoteurRendu()`. Sans moteur fourni,
 *  `Tegula3D` crée le sien et le libère lui-même, comme avant.
 *
 *  Les chargeurs DRACO et KTX2 suivent le moteur de rendu : ceux du premier
 *  modèle sont repris (`params.chargeursPartages`) par les suivants tant que le
 *  moteur de rendu ne change pas, et libérés avec lui. KTX2 est calé sur ce
 *  moteur (`detectSupport`), d'où le lien. Le premier modèle les crée comme
 *  avant ; la façade les adopte juste après sa construction.
 *
 *  Les images HDRI (shared/HDRI.js) et la texture du texte de chargement
 *  (core/LoaderScreen.js) suivent aussi le moteur de rendu : recréées à chaque
 *  modèle, elles laissaient chacune une texture de plus sur la carte graphique.
 *
 *  Un modèle ouvert après un autre (`params.modeleSuivant`) est révélé sans
 *  l'attente minimale du premier (voir `delaiRevelation`, shared/ReglagesEssai.js).
 *
 *  ⚠️ `charger` ne détruit le moteur précédent que s'il vit encore : le produit
 *  peut l'avoir détruit lui-même (il le fait avant de préparer le moteur de
 *  rendu, pour garder l'ancien modèle tant que le suivant n'est pas lu).
 *
 *  Les modules inscrits (core/Modules.js) sont installés sur chaque moteur, juste
 *  après sa construction.
 *
 *  Dépendances : Tegula3D.js, core/DescripteurModele.js, core/Modules.js,
 *  core/RendererManager.js, core/LoaderScreen.js, shared/HDRI.js.
 * ==========================================================================*/

import { Tegula3D } from './Tegula3D.js';
import { parametresDepuisDescripteur } from './core/DescripteurModele.js';
import { installerLesModules } from './core/Modules.js';
import { libererLesHDRIDuMoteur } from './shared/HDRI.js';
import { libererLeTexteDuMoteur } from './core/LoaderScreen.js';
import { disposeRenderer } from './core/RendererManager.js';

export class TegulaViewer {
    /**
     * @param {HTMLElement} element  le conteneur du viewer
     */
    constructor(element) {
        this.element = element;
        this._moteur = null;
        this._moteurRendu = null;
        this._chargeurs = null;
        this._modelesServis = 0;
    }

    /** Le moteur du modèle ouvert, ou `null` s'il n'y en a pas (ou plus). */
    get moteur() {
        return this._moteur && !this._moteur._isDestroyed ? this._moteur : null;
    }

    /** Le moteur de rendu gardé entre deux modèles, ou `null`. */
    get moteurRendu() {
        return this._moteurRendu;
    }

    /**
     * Ouvre un modèle.
     *
     * @param {object|null} descripteur  voir core/DescripteurModele.js
     * @param {object}      [complements]  paramètres du moteur hors descripteur ;
     *   `renderer`, s'il est donné, passe à la façade, qui le garde
     * @returns {Tegula3D} le moteur créé
     */
    charger(descripteur, complements = {}) {
        this._libererMoteur();

        // Un autre moteur de rendu (ou aucun) : l'ancien ne sert plus.
        const fourni = complements.renderer ?? null;
        if (fourni !== this._moteurRendu) this.libererMoteurRendu();
        this._moteurRendu = fourni;

        this._moteur = new Tegula3D({
            container: this.element,
            ...parametresDepuisDescripteur(descripteur),
            ...complements,
            moteurRenduPartage: !!fourni,
            chargeursPartages: this._chargeurs,
            modeleSuivant: this._modelesServis > 0,
        });
        this._modelesServis++;
        if (fourni) this._adopterLesChargeurs(this._moteur);
        installerLesModules(this._moteur);
        return this._moteur;
    }

    /**
     * Garde les chargeurs DRACO et KTX2 créés par le premier modèle servi par
     * ce moteur de rendu ; le moteur ne les libérera plus.
     *
     * @param {Tegula3D} moteur  le moteur qui vient d'être construit
     */
    _adopterLesChargeurs(moteur) {
        if (this._chargeurs || !moteur.ktx2Loader || !moteur.dracoLoader) return;
        this._chargeurs = { ktx2Loader: moteur.ktx2Loader, dracoLoader: moteur.dracoLoader };
        moteur._chargeursPartages = true;
    }

    /** Libère les chargeurs gardés (workers de décodage compris). */
    _libererLesChargeurs() {
        const c = this._chargeurs;
        this._chargeurs = null;
        if (!c) return;
        try { c.ktx2Loader.dispose(); } catch (_) { /* déjà libéré */ }
        try { c.dracoLoader.dispose(); } catch (_) { /* déjà libéré */ }
    }

    /**
     * Libère le moteur de rendu gardé (connexion WebGPU comprise) et les
     * chargeurs calés sur lui.
     */
    libererMoteurRendu() {
        this._libererLesChargeurs();
        const r = this._moteurRendu;
        this._moteurRendu = null;
        if (r) {
            try { libererLesHDRIDuMoteur(r); } catch (_) { /* déjà libérées */ }
            try { libererLeTexteDuMoteur(r); } catch (_) { /* déjà libéré */ }
            try { disposeRenderer(r); } catch (_) { /* déjà libéré */ }
        }
    }

    /**
     * Libère le moteur et le moteur de rendu. Un modèle ouvert ensuite est
     * de nouveau le premier (attente de révélation complète).
     */
    dispose() {
        this._modelesServis = 0;
        try { this._libererMoteur(); } finally { this.libererMoteurRendu(); }
    }

    /** Libère le moteur s'il vit encore, en gardant le moteur de rendu. */
    _libererMoteur() {
        const moteur = this.moteur;
        this._moteur = null;
        if (moteur) moteur.destroy();
        this._viderObjetsDeRendu();
    }

    /**
     * Vide le cache d'objets de rendu du moteur de rendu gardé.
     *
     * ⚠️ Le moteur unifié garde dans une liste FORTE (`_renderObjects`) un objet
     * de rendu par objet dessiné, qui n'en sort que si l'objet ou son matériau
     * reçoit `dispose`. Une partie n'est jamais annoncée : les maillages
     * internes du générateur d'environnement (PMREM) de three, un par modèle
     * qui a un ciel, des métaux ou un HDRI, et les objets rendus seuls. Sans ce
     * vidage, chaque changement de modèle retenait les scènes précédentes
     * (environ 2,6 Mo de tas et une texture de la carte graphique par
     * changement, mesuré). `RenderObjects.dispose()` est la méthode que three
     * appelle en libérant le moteur ; l'objet reste utilisable, le modèle
     * suivant reconstruit ses objets de rendu. Rien n'est vidé tant qu'un
     * moteur vit (il n'y en a plus à cet instant).
     */
    _viderObjetsDeRendu() {
        const r = this._moteurRendu;
        const objets = r?._objects;
        if (typeof objets?.dispose === 'function') {
            try { objets.dispose(); } catch (_) { /* moteur de rendu déjà libéré */ }
        }

        // ⚠️ Le moteur unifié garde aussi une table FORTE géométrie → écouteur
        // de libération (`Geometries._geometryDisposeListeners`), vidée
        // seulement quand la géométrie est libérée. Les géométries internes du
        // générateur d'environnement de three ne le sont jamais : chaque
        // écouteur retenait un objet de rendu, son matériau et la texture HDRI
        // du modèle précédent (4 Mo chacune, mesuré). On joue l'écouteur des
        // seules géométries de ce générateur, reconnaissables à leur attribut
        // `outputDirection` : il libère leurs tampons côté moteur.
        //
        // ⚠️ SURTOUT PAS TOUTES LES GÉOMÉTRIES : certaines (quad de sortie,
        // géométrie partagée des sprites) servent encore au rendu suivant, et
        // détruire leurs tampons fait refuser chaque soumission
        // (« Buffer used in submit while destroyed »), puis replier sur WebGL.
        const ecouteurs = r?._geometries?._geometryDisposeListeners;
        if (ecouteurs instanceof Map) {
            for (const [geometrie, liberer] of [...ecouteurs.entries()]) {
                if (!geometrie?.attributes?.outputDirection) continue;
                try { liberer(); } catch (_) { /* déjà libérée */ }
            }
        }
    }
}
