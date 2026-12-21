/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * ============================================================================
 *  GlbNu.js , ouvrir un GLB nu par le chemin des tilesets
 *  Tegula , (c) 2026
 * ============================================================================
 *
 *  Rôle : `adresseTilesetPourGlb(adresse)` lit le morceau JSON d'un `.glb`
 *  (quelques kilo-octets en tête du fichier, par requêtes partielles), en
 *  fabrique le tileset à tuile unique (`shared/TuileUnique.js`) et le rend
 *  sous une adresse `blob:`. Le moteur de tuiles, le calcul de profondeur et
 *  tout le reste du chargeur lisent cette adresse comme celle d'un
 *  `tileset.json` ordinaire : rien d'autre ne distingue un GLB nu.
 *
 *  Le GLB lui-même est ensuite téléchargé par le moteur de tuiles, comme le
 *  contenu de n'importe quelle tuile.
 *
 *  ⚠️ L'adresse du contenu est ABSOLUE : une adresse relative se résoudrait
 *  contre l'adresse `blob:` du tileset, qui n'a pas de dossier.
 *
 *  ⚠️ L'adresse `blob:` retient le document tant qu'elle n'est pas révoquée :
 *  elle vit dans un `TilesetDeGlb`, rangé sur le moteur (`_tuileUnique`) et
 *  libéré par `Tegula3D.destroy()` (`core/SousSystemes.js`). Pas avant : le
 *  calcul de profondeur et le moteur de tuiles la relisent pendant le
 *  chargement.
 *
 *  ⚠️ Un serveur qui ignore les requêtes partielles rend tout le fichier en
 *  200 : on le lit alors en flux et l'on s'arrête dès que les octets voulus
 *  sont arrivés, sans télécharger le reste.
 *
 *  Dépendances : shared/TuileUnique.js.
 * ==========================================================================*/

import {
    TETE_GLB, longueurMorceauJson, boiteTuileUnique, tilesetTuileUnique,
} from '../shared/TuileUnique.js';

/**
 * Les octets `[debut, fin[` d'une ressource.
 * @param {string} adresse
 * @param {number} debut
 * @param {number} fin   exclu
 * @returns {Promise<ArrayBuffer>}
 */
async function lireOctets(adresse, debut, fin) {
    const reponse = await fetch(adresse, { headers: { Range: `bytes=${debut}-${fin - 1}` } });
    if (!reponse.ok) throw new Error(`GLB inaccessible (${reponse.status}) : ${adresse}`);

    // 1. Requête partielle honorée : la tranche demandée, et elle seule.
    if (reponse.status === 206) return reponse.arrayBuffer();

    // 2. Fichier entier : lecture en flux jusqu'à `fin`, puis abandon.
    const lecteur = reponse.body.getReader();
    const morceaux = [];
    let recu = 0;
    while (recu < fin) {
        const { done, value } = await lecteur.read();
        if (done) break;
        morceaux.push(value);
        recu += value.byteLength;
    }
    lecteur.cancel().catch(() => {});
    const tout = new Uint8Array(recu);
    let pos = 0;
    for (const m of morceaux) { tout.set(m, pos); pos += m.byteLength; }
    return tout.slice(debut, fin).buffer;
}

/**
 * Le document glTF (morceau JSON) d'un GLB distant.
 * @param {string} adresse  adresse absolue du `.glb`
 * @returns {Promise<object>}
 */
export async function lireDocumentGlb(adresse) {
    const longueur = longueurMorceauJson(await lireOctets(adresse, 0, TETE_GLB));
    const brut = await lireOctets(adresse, TETE_GLB, TETE_GLB + longueur);
    return JSON.parse(new TextDecoder().decode(brut));
}

/**
 * Le tileset fabriqué pour un GLB nu, et son adresse `blob:`. Un objet à
 * libérer plutôt qu'une chaîne, pour que la destruction du moteur la révoque
 * par la liste commune des sous-systèmes.
 */
export class TilesetDeGlb {
    /** @param {string} url  adresse `blob:` du tileset */
    constructor(url) {
        this.url = url;
    }

    /** Révoque l'adresse : le document n'est plus retenu. */
    dispose() {
        if (this.url) URL.revokeObjectURL(this.url);
        this.url = null;
    }
}

/**
 * L'adresse `blob:` d'un tileset à tuile unique qui enveloppe le GLB.
 * @param {string} adresse  adresse du `.glb`, relative à la page ou absolue
 * @returns {Promise<{url: string, doc: object}>} `url` est à révoquer par
 *          `URL.revokeObjectURL` quand le moteur est détruit ; `doc` est le
 *          morceau JSON du GLB, déjà lu, que l'appelant peut classer
 */
export async function adresseTilesetPourGlb(adresse) {
    const absolue = new URL(adresse, window.location.href).href;
    const doc = await lireDocumentGlb(absolue);
    const tileset = tilesetTuileUnique(boiteTuileUnique(doc), absolue);
    const document = new Blob([JSON.stringify(tileset)], { type: 'application/json' });
    return { url: URL.createObjectURL(document), doc };
}
