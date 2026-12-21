/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * ============================================================================
 *  DecodeurCopc.js , l'équipe de workers qui décompresse les nœuds d'un COPC
 *  Tegula , (c) 2026
 * ============================================================================
 *
 *  Rôle : répartir les nœuds entre quelques workers et rendre une promesse par
 *  nœud. Créée par `core/SourceCopc.js`, qui la libère par `dispose()`.
 *
 *  Dépend de : core/DecodeurCopc.worker.js.
 *
 *  ⚠️ `dispose()` arrête les workers en plein travail : les promesses en attente
 *     sont rejetées, sans quoi le moteur de tuiles les attendrait toujours.
 * ==========================================================================*/

/** Nombre de workers au plus : au-delà, le réseau ne les alimente plus. */
const WORKERS_MAX = 4;

/** Cœurs laissés au fil principal et au navigateur. */
const COEURS_RESERVES = 2;

export class DecodeurCopc {
    constructor() {
        const coeurs = navigator.hardwareConcurrency || 4;
        const nombre = Math.min(WORKERS_MAX, Math.max(1, coeurs - COEURS_RESERVES));
        this._attentes = new Map();
        this._dernierId = 0;
        this._workers = Array.from({ length: nombre }, () => this._creerWorker());
    }

    /** Un worker et le nombre de nœuds qu'il a en charge. */
    _creerWorker() {
        const worker = new Worker(new URL('./DecodeurCopc.worker.js', import.meta.url), { type: 'module' });
        const poste = { worker, charge: 0 };
        worker.onmessage = ({ data }) => this._recevoir(poste, data);
        // Worker qui n'a pas pu démarrer, ou tombé : rien ne répondra plus.
        worker.onerror = (e) => this._rejeterTout(new Error(`décodeur COPC arrêté : ${e.message || 'erreur'}`));
        return poste;
    }

    _recevoir(poste, reponse) {
        poste.charge--;
        const attente = this._attentes.get(reponse.id);
        if (!attente) return;
        this._attentes.delete(reponse.id);
        if (reponse.erreur) attente.reject(new Error(reponse.erreur));
        else attente.resolve(reponse);
    }

    _rejeterTout(erreur) {
        for (const { reject } of this._attentes.values()) reject(erreur);
        this._attentes.clear();
    }

    /**
     * Décompresse un nœud sur le worker le moins chargé.
     *
     * @param {{octets: ArrayBuffer, points: number, description: object,
     *          reperes: (object|null)}} travail  voir le worker ; `octets` est
     *          transféré, donc illisible ensuite
     * @returns {Promise<{positions: Uint16Array, couleurs: TypedArray, reperes: object}>}
     */
    decoder(travail) {
        const poste = this._workers.reduce((a, b) => (b.charge < a.charge ? b : a));
        const id = ++this._dernierId;
        poste.charge++;
        return new Promise((resolve, reject) => {
            this._attentes.set(id, { resolve, reject });
            poste.worker.postMessage({ ...travail, id }, [travail.octets]);
        });
    }

    dispose() {
        for (const { worker } of this._workers) worker.terminate();
        this._rejeterTout(new DOMException('décodeur COPC libéré', 'AbortError'));
    }
}
