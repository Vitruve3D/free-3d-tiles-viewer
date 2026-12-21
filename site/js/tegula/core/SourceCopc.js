/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * ============================================================================
 *  SourceCopc.js , ouvrir un COPC distant par le chemin des tilesets
 *  Tegula , (c) 2026
 * ============================================================================
 *
 *  Rôle : lire l'en-tête et l'index d'un `.copc.laz`, en fabriquer un tileset
 *  (`shared/Copc.js`) servi sous une adresse `blob:`, et fournir au moteur de
 *  tuiles le greffon qui va chercher chaque nœud dans le fichier d'origine. Le
 *  reste du viewer ne distingue pas ce nuage d'un tileset ordinaire.
 *
 *  Rien n'est converti ni copié : seuls les nœuds visibles sont téléchargés,
 *  directement chez l'éditeur du fichier.
 *
 *  Cycle de vie : créée par `core/ModelLoader.js`, rangée sur le moteur
 *  (`v._copc`), libérée par `Tegula3D.destroy()` (`core/SousSystemes.js`).
 *
 *  Dépend de : core/LecteurCopc.js, core/DecodeurCopc.js, shared/Copc.js,
 *  shared/PlacementProjete.js, three. Chargé à la demande : la décompression et
 *  les projections ne pèsent que sur qui ouvre un COPC.
 *
 *  Pièges :
 *    ⚠️ LE NŒUD RACINE PASSE DEVANT LES AUTRES : il établit les repères de couleur
 *       communs à tout le nuage (`shared/AttributsLas.js`). Il est donc lu dès
 *       l'ouverture, et chaque nœud attend sa réponse ;
 *    ⚠️ les tableaux rendus à la tuile racine sont gardés : le moteur peut la
 *       décharger puis la redemander.
 * ==========================================================================*/

import * as THREE from 'three';

import { DecodeurCopc } from './DecodeurCopc.js';
import { LecteurCopc } from './LecteurCopc.js';
import {
    CLE_RACINE, TETE_COPC,
    cleDeLAdresse, cubeDuNoeud, lireEnteteCopc, lirePageIndex, origineCopc, tilesetCopc,
} from '../shared/Copc.js';
import { matriceEcef } from '../shared/PlacementProjete.js';

/**
 * Lectures simultanées au plus. Au-delà, le débit n'augmente plus, et les nœuds
 * devenus inutiles s'accumulent en route pendant une manipulation.
 */
const LECTURES_SIMULTANEES = 6;

export class SourceCopc {
    /** @param {string} adresse  adresse absolue du `.copc.laz` */
    constructor(adresse) {
        /** Adresse `blob:` du tileset fabriqué, ou `null` avant `ouvrir()`. */
        this.url = null;
        this.lecturesSimultanees = LECTURES_SIMULTANEES;
        this._lecteur = new LecteurCopc(adresse);
        this._decodeur = new DecodeurCopc();
        this._annulation = new AbortController();
        this._noeuds = new Map();
        this._pages = new Map();
        this._entete = null;
        this._racine = null;
    }

    /**
     * Lit l'en-tête et la première page d'index, et fabrique le tileset.
     *
     * @param {{geolocalise: boolean}} options  poser le nuage sur le globe, d'après
     *        le système de coordonnées écrit dans le fichier
     */
    async ouvrir({ geolocalise }) {
        const { signal } = this._annulation;

        // 1. L'en-tête, puis l'index.
        this._entete = lireEnteteCopc(await this._lecteur.lireTete(TETE_COPC, signal));
        const page = await this._lirePage(this._entete.pageRacine, signal);

        // 2. La racine part tout de suite : elle est toujours affichée.
        this._racine = this._decoderRacine(signal);
        // Une erreur est rendue à la tuile qui l'attend, pas perdue ici.
        this._racine.catch(() => {});

        // 3. Le tileset.
        const transform = geolocalise ? this._matrice() : null;
        const tileset = tilesetCopc(this._entete, page, CLE_RACINE, transform);
        this.url = URL.createObjectURL(new Blob([JSON.stringify(tileset)], { type: 'application/json' }));
    }

    /** La place du nuage sur le globe, ou `null` si le fichier ne la dit pas. */
    _matrice() {
        const { wkt, min, max } = this._entete;
        const demi = Math.max(max[0] - min[0], max[1] - min[1]) / 2;
        const matrice = matriceEcef(wkt, origineCopc(this._entete), demi);
        if (!matrice) console.warn('[COPC] système de coordonnées absent ou illisible : nuage non géoréférencé.');
        return matrice;
    }

    /** Lit une page d'index et retient ce qu'elle décrit. */
    async _lirePage({ debut, longueur }, signal) {
        const page = lirePageIndex(await this._lecteur.lire(debut, longueur, signal));
        for (const [cle, noeud] of page.noeuds) this._noeuds.set(cle, noeud);
        for (const [cle, suite] of page.pages) this._pages.set(cle, suite);
        return page;
    }

    /** Le tileset externe d'une page plus profonde. */
    async _lireSousTileset(cle, signal) {
        const page = await this._lirePage(this._pages.get(cle), signal);
        return tilesetCopc(this._entete, page, cle);
    }

    /** Les octets d'un nœud, compressés. */
    _lireNoeud(cle, signal) {
        const { debut, longueur } = this._noeuds.get(cle);
        return this._lecteur.lire(debut, longueur, signal);
    }

    /** Ce que le worker doit savoir d'un nœud. */
    _description(cle) {
        const { echelle, decalage, format, longueurPoint } = this._entete;
        return { echelle, decalage, format, longueur: longueurPoint, cube: cubeDuNoeud(this._entete, cle) };
    }

    /** Lit et décode le nœud racine ; ses repères valent pour tout le nuage. */
    async _decoderRacine(signal) {
        const octets = await this._lireNoeud(CLE_RACINE, signal);
        return this._decoder(CLE_RACINE, octets, null);
    }

    _decoder(cle, octets, reperes) {
        const { points } = this._noeuds.get(cle);
        return this._decodeur.decoder({ octets, points, description: this._description(cle), reperes });
    }

    /** L'objet affichable d'un nœud. */
    async _creerPoints(cle, octets) {
        const racine = await this._racine;
        const { positions, couleurs } = cle === CLE_RACINE
            ? racine
            : await this._decoder(cle, octets, racine.reperes);

        const geometrie = new THREE.BufferGeometry();
        geometrie.setAttribute('position', new THREE.BufferAttribute(positions, 4, true));
        geometrie.setAttribute('color', new THREE.BufferAttribute(couleurs, 4, true));

        // Les positions sont des fractions du cube : l'objet leur rend taille et place.
        const points = new THREE.Points(geometrie, new THREE.PointsMaterial({ vertexColors: true }));
        const { coin, cote } = cubeDuNoeud(this._entete, cle);
        const origine = origineCopc(this._entete);
        points.position.fromArray(coin.map((c, axe) => c - origine[axe]));
        points.scale.setScalar(cote);
        points.updateMatrix();
        return points;
    }

    /**
     * Le greffon du moteur de tuiles : il répond aux adresses fictives du tileset
     * et laisse passer toutes les autres (`null`).
     */
    greffon() {
        return {
            name: 'TEGULA_COPC',
            fetchData: (adresse, { signal } = {}) => {
                const cle = cleDeLAdresse(adresse);
                if (!cle) return null;
                if (this._pages.has(cle)) return this._lireSousTileset(cle, signal);
                // La racine est déjà en route ; la tuile n'attend que sa réponse.
                if (cle === CLE_RACINE) return this._racine.then(({ positions }) => positions.buffer);
                return this._lireNoeud(cle, signal);
            },
            parseToMesh: (octets, _tuile, _extension, adresse) => {
                const cle = cleDeLAdresse(adresse);
                return cle ? this._creerPoints(cle, octets) : null;
            },
        };
    }

    dispose() {
        this._annulation.abort();
        this._decodeur.dispose();
        if (this.url) URL.revokeObjectURL(this.url);
        this.url = null;
    }
}
