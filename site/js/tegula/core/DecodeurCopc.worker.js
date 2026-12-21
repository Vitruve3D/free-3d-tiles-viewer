/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * ============================================================================
 *  DecodeurCopc.worker.js , décompresser un nœud de COPC hors du fil principal
 *  Tegula , (c) 2026
 * ============================================================================
 *
 *  Rôle : un nœud compte jusqu'à 300 000 points et sa décompression prend
 *  plusieurs dixièmes de seconde, ce qui figerait l'image. Elle se fait donc ici,
 *  avec la fabrication des tableaux de positions et de couleurs.
 *
 *  Message entrant : { id, octets, points, description, reperes }
 *    `reperes` vaut `null` pour le nœud racine, qui les établit.
 *  Message sortant : { id, positions, couleurs, reperes } ou { id, erreur }.
 *  Les tableaux sont transférés, pas copiés.
 *
 *  Dépend de : laz-perf (décompression LAZ, WebAssembly), shared/AttributsLas.js.
 *
 *  ⚠️ La mémoire du WebAssembly peut changer d'adresse quand elle grandit : on
 *     relit `HEAPU8` après chaque bloc, jamais une vue gardée.
 * ==========================================================================*/

import { createLazPerf } from 'laz-perf/lib/worker/index.js';
import adresseWasm from 'laz-perf/lib/worker/laz-perf.wasm?url';

import { attributsDuNoeud, reperesDuNoeud } from '../shared/AttributsLas.js';

/** Points décompressés d'affilée avant d'être recopiés. */
const BLOC = 4096;

const lazPerf = createLazPerf({ locateFile: () => adresseWasm });

/**
 * Les points d'un nœud, décompressés bout à bout.
 *
 * @param {ArrayBuffer} octets  le nœud tel qu'il est dans le fichier
 * @param {number} points       leur nombre
 * @param {{longueur: number, format: number}} description
 * @returns {Promise<ArrayBuffer>}
 */
async function decompresser(octets, points, { longueur, format }) {
    const lp = await lazPerf;
    const brut = new Uint8Array(points * longueur);
    const source = lp._malloc(octets.byteLength);
    const bloc = lp._malloc(BLOC * longueur);
    const decodeur = new lp.ChunkDecoder();
    try {
        lp.HEAPU8.set(new Uint8Array(octets), source);
        decodeur.open(format, longueur, source);
        for (let fait = 0; fait < points; fait += BLOC) {
            const nombre = Math.min(BLOC, points - fait);
            for (let i = 0; i < nombre; i++) decodeur.getPoint(bloc + i * longueur);
            brut.set(lp.HEAPU8.subarray(bloc, bloc + nombre * longueur), fait * longueur);
        }
    } finally {
        // Un objet WebAssembly ne se ramasse pas tout seul.
        decodeur.delete();
        lp._free(bloc);
        lp._free(source);
    }
    return brut.buffer;
}

self.onmessage = async ({ data }) => {
    const { id, octets, points, description } = data;
    try {
        const brut = await decompresser(octets, points, description);
        const reperes = data.reperes
            ?? reperesDuNoeud(brut, description.longueur, description.format);
        const { positions, couleurs } = attributsDuNoeud(brut, description, reperes);
        self.postMessage({ id, positions, couleurs, reperes }, [positions.buffer, couleurs.buffer]);
    } catch (e) {
        self.postMessage({ id, erreur: String(e?.message || e) });
    }
};
