/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * ============================================================================
 *  LecteurCopc.js , lire des morceaux d'un COPC distant
 *  Tegula , (c) 2026
 * ============================================================================
 *
 *  Rôle : `lire(debut, longueur)` rend une tranche du fichier par une requête
 *  partielle. Une requête refusée parce que le serveur est trop sollicité est
 *  rejouée après le délai qu'il demande.
 *
 *  Dépendances : aucune.
 *
 *  Pièges :
 *    ⚠️ LE SERVEUR DE L'IGN LIMITE LE NOMBRE DE REQUÊTES : 10 par seconde sur
 *       l'adresse publiée (`/telechargement/…`), 200 sur la même précédée de
 *       `/chunk`, faite pour les lectures partielles. On passe donc par la
 *       seconde, et l'on revient à l'adresse d'origine si elle ne répond pas ;
 *    ⚠️ un serveur sans requête partielle rendrait le fichier entier à chaque
 *       nœud, plusieurs centaines de mégaoctets : on refuse d'ouvrir.
 * ==========================================================================*/

/** Serveur de téléchargement de l'IGN, et le préfixe de ses lectures partielles. */
const HOTE_IGN = 'data.geopf.fr';
const CHEMIN_IGN = '/telechargement/';
const PREFIXE_PARTIEL_IGN = '/chunk';

/** Réponses qui demandent de revenir plus tard. */
const REPONSES_A_REJOUER = [429, 503];

/** Nombre de reprises d'une même lecture, et attente par défaut (secondes). */
const REPRISES_MAX = 5;
const ATTENTE_PAR_DEFAUT = 2;

/**
 * L'adresse à employer pour les lectures partielles.
 * @param {string} adresse  absolue
 */
export function adressePourLecturesPartielles(adresse) {
    const url = new URL(adresse);
    if (url.hostname === HOTE_IGN && url.pathname.startsWith(CHEMIN_IGN)) {
        url.pathname = PREFIXE_PARTIEL_IGN + url.pathname;
    }
    return url.href;
}

/** Attend, sauf si le signal annule d'ici là. */
function attendre(secondes, signal) {
    return new Promise((resolve, reject) => {
        const annuler = () => { clearTimeout(minuterie); reject(signal.reason); };
        const minuterie = setTimeout(() => {
            signal?.removeEventListener('abort', annuler);
            resolve();
        }, secondes * 1000);
        signal?.addEventListener('abort', annuler, { once: true });
    });
}

export class LecteurCopc {
    /** @param {string} adresse  adresse absolue du `.copc.laz` */
    constructor(adresse) {
        this._origine = adresse;
        this.adresse = adressePourLecturesPartielles(adresse);
    }

    /**
     * Une tranche du fichier.
     *
     * @param {number} debut
     * @param {number} longueur
     * @param {AbortSignal} [signal]
     * @returns {Promise<ArrayBuffer>} plus courte que demandé en fin de fichier
     */
    async lire(debut, longueur, signal) {
        for (let reprise = 0; ; reprise++) {
            const reponse = await fetch(this.adresse, {
                headers: { Range: `bytes=${debut}-${debut + longueur - 1}` },
                signal,
            });
            if (reponse.status === 206) return reponse.arrayBuffer();

            // Le corps d'une réponse qu'on ne lit pas retient sa connexion.
            reponse.body?.cancel().catch(() => {});
            if (REPONSES_A_REJOUER.includes(reponse.status) && reprise < REPRISES_MAX) {
                const demande = Number(reponse.headers.get('retry-after'));
                await attendre(demande > 0 ? demande : ATTENTE_PAR_DEFAUT, signal);
                continue;
            }
            if (reponse.ok) throw new Error('ce serveur ne permet pas la lecture partielle, nécessaire à un COPC');
            throw new Error(`COPC inaccessible (${reponse.status}) : ${this.adresse}`);
        }
    }

    /**
     * Le début du fichier. Première lecture : c'est elle qui juge l'adresse
     * substituée et revient à celle d'origine si elle échoue.
     */
    async lireTete(longueur, signal) {
        try {
            return await this.lire(0, longueur, signal);
        } catch (e) {
            if (signal?.aborted || this.adresse === this._origine) throw e;
            this.adresse = this._origine;
            return this.lire(0, longueur, signal);
        }
    }
}
