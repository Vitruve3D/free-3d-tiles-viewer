/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * ============================================================================
 *  Fondu.js , fondu entre une tuile et celles qui la remplacent
 *  Tegula , (c) 2026
 * ============================================================================
 *
 * Rôle : décider quelles tuiles se mélangent, et faire avancer leur part de
 * trame à chaque image. Le masque lui-même est dans `layers/FonduTSL.js`.
 *
 * Dépendances : appelé par `core/Visibilite.js`, qui montre et cache réellement
 * les tuiles (`appliquer`).
 *
 * Réglage d'adresse : `?fondu=<ms>`, durée du fondu ; 0 rend la bascule directe.
 *
 * ⚠️ Sans effet sur les nuages de points et pendant un mode d'affichage
 *    (Normales, Relief, Rayons X, ombrage) : ces matériaux ne portent pas la
 *    trame, et leurs tuiles basculent d'un coup (`porteLaTrame`).
 * ==========================================================================*/

/** Écart entre les valeurs « arrive » et « part » dans `userData.tegulaFondu`. */
export const DECALAGE_DEPART = 2;

/** Durée du fondu, en millisecondes : assez pour adoucir, trop court pour gêner. */
const DUREE_MS = 250;

/** Durée demandée par l'adresse, sinon la durée normale ; 0 éteint le fondu. */
export function dureeDuFondu() {
    try {
        const ms = new URLSearchParams(location.search).get('fondu');
        return ms !== null && Number(ms) >= 0 ? Number(ms) : DUREE_MS;
    } catch { return DUREE_MS; }
}

/** Les matériaux affichés de cette tuile savent-ils se tramer ? */
function porteLaTrame(tuile) {
    let maillages = 0, trames = 0;
    tuile.engineData?.scene?.traverse((o) => {
        if (!o.isMesh) return;
        maillages++;
        if ([].concat(o.material).every((m) => m?.opacityNode)) trames++;
    });
    return maillages > 0 && trames === maillages;
}

/** Écrit la part de trame sur tous les maillages d'une tuile. */
function poserLaPart(tuile, part) {
    tuile.engineData?.scene?.traverse((o) => { if (o.isMesh) o.userData.tegulaFondu = part; });
}

/**
 * Retire ou rend l'ombre d'une tuile qui part. Celles qui la remplacent portent
 * déjà la leur : la garder assombrirait l'image jusqu'à la fin du fondu.
 */
function projeterUneOmbre(tuile, oui) {
    tuile.engineData?.scene?.traverse((o) => {
        if (!o.isMesh) return;
        if (!oui && o.castShadow) { o.castShadow = false; o.userData.tegulaOmbreRetiree = true; }
        if (oui && o.userData.tegulaOmbreRetiree) { o.castShadow = true; o.userData.tegulaOmbreRetiree = false; }
    });
}

/**
 * Rend un matériau copié capable du même fondu que son modèle : ni `copy` ni
 * `clone` ne reprennent un nœud.
 */
export function copierLaTrame(modele, copie) {
    if (!modele.opacityNode) return;
    copie.opacityNode = modele.opacityNode;
    copie.setupObserver = modele.setupObserver;
}

/**
 * Prépare la question « cette tuile est-elle au-dessus ou au-dessous d'une de
 * celles-ci dans l'arbre ? », donc tient-elle leur place.
 *
 * ⚠️ Les ancêtres sont relevés une fois : comparer les tuiles deux à deux bloque
 *    l'image plus de 80 ms quand plusieurs centaines basculent ensemble.
 *
 * @param {Iterable} tuiles
 * @returns {(tuile: object) => boolean}
 */
export function liensAvec(tuiles) {
    const groupe = new Set(tuiles);
    const audessus = new Set();
    for (const t of groupe) {
        for (let p = t.parent; p && !audessus.has(p); p = p.parent) audessus.add(p);
    }
    return (tuile) => {
        if (groupe.size === 0) return false;
        if (audessus.has(tuile)) return true;
        for (let p = tuile.parent; p; p = p.parent) if (groupe.has(p)) return true;
        return false;
    };
}

export class Fondu {
    /**
     * @param {object}   v          viewer
     * @param {number}   duree      durée du fondu, en ms
     * @param {Function} appliquer  (tuile, visible) : montre ou cache réellement
     */
    constructor(v, duree, appliquer) {
        this.v = v;
        this.duree = duree;
        this.appliquer = appliquer;
        this.attente = new Map();    // tuile → visibilité demandée, pas encore appliquée
        this.arrivent = new Set();   // montrées, sans un pixel, jusqu'au départ du fondu
        this.enCours = null;         // { debut, arrivent, partent }
        this.stats = { fondus: 0, tuiles: 0, interrompus: 0 };
    }

    /**
     * Retient une bascule demandée par la traversée : seule la vidange sait
     * quelles tuiles en remplacent d'autres.
     */
    demander(tuile, visible, affichee) {
        this.attente.delete(tuile);
        const montree = affichee && !this.enCours?.partent.has(tuile);
        if (visible === montree) return;
        this.attente.set(tuile, visible);
        this.v._needsRedraw = true;
    }

    /**
     * Applique les bascules retenues, une fois par image. Les tuiles à cacher
     * attendent que toutes celles à montrer le soient.
     *
     * @param {number}  budget  premières apparitions permises par image
     * @param {WeakSet} vues    scènes déjà montrées au moins une fois
     */
    vider(budget, vues) {
        this.avancer();
        if (this.attente.size === 0) return;
        const demandes = [...this.attente];
        const partantes = demandes.filter(([, visible]) => !visible).map(([t]) => t);
        const remplaceUnePartante = liensAvec(partantes);

        let premieres = 0, restent = false;
        for (const [t, visible] of demandes) {
            if (!visible) continue;
            const dejaVue = vues.has(t.engineData?.scene ?? t);
            if (!dejaVue && premieres >= budget) { restent = true; continue; }
            this.attente.delete(t);
            if (!dejaVue) premieres++;
            if (t.internal?.loadingState === 4 && t.engineData?.scene) this.montrer(t, remplaceUnePartante(t));
        }
        if (restent) { this.v._needsRedraw = true; return; }
        this.attente.clear();
        this.lancer(partantes);
    }

    /** Montre une tuile ; invisible à l'écran si une autre tient encore sa place. */
    montrer(tuile, remplaceUnePartante) {
        if (this.enCours?.partent.delete(tuile)) { this.retablir(tuile); return; }
        const remplace = remplaceUnePartante && porteLaTrame(tuile);
        poserLaPart(tuile, remplace ? 0 : 1);
        if (remplace) this.arrivent.add(tuile);
        this.appliquer(tuile, true);
    }

    /** Lance le fondu entre les tuiles arrivées et celles qui partent. */
    lancer(partantes) {
        this.terminer();
        const estRemplacee = liensAvec(this.arrivent);
        const partent = new Set();
        for (const d of partantes) {
            if (estRemplacee(d) && porteLaTrame(d)) partent.add(d); else this.appliquer(d, false);
        }
        // ⚠️ Une arrivante dont personne ne tient plus la place s'affiche tout de
        // suite : la laisser monter seule montrerait un trou.
        const prendUnePlace = liensAvec(partent);
        for (const a of this.arrivent) {
            if (prendUnePlace(a)) continue;
            this.arrivent.delete(a);
            poserLaPart(a, 1);
        }
        if (partent.size === 0) return;
        this.enCours = { debut: performance.now(), arrivent: this.arrivent, partent };
        this.arrivent = new Set();
        for (const t of partent) projeterUneOmbre(t, false);
        this.v._basculesDepuisOmbre = (this.v._basculesDepuisOmbre || 0) + 1;
        this.stats.fondus++;
        this.stats.tuiles += partent.size + this.enCours.arrivent.size;
        this.avancer();
    }

    /** Une image de plus ; à la fin, cache les tuiles parties. */
    avancer() {
        if (!this.enCours) return;
        const part = Math.min(1, (performance.now() - this.enCours.debut) / this.duree);
        if (part >= 1) { this.terminer(); return; }
        for (const t of this.enCours.arrivent) poserLaPart(t, part);
        for (const t of this.enCours.partent) poserLaPart(t, DECALAGE_DEPART + part);
        this.v._needsRedraw = true;
    }

    /** Amène tout de suite le fondu en cours à sa fin. */
    terminer() {
        const f = this.enCours;
        if (!f) return;
        this.enCours = null;
        for (const t of f.arrivent) poserLaPart(t, 1);
        for (const t of f.partent) { this.appliquer(t, false); this.retablir(t); }
        this.v._needsRedraw = true;
    }

    /** Rend à une tuile son dessin entier et son ombre. */
    retablir(tuile) {
        poserLaPart(tuile, 1);
        projeterUneOmbre(tuile, true);
    }

    /** La tuile est détruite : on l'oublie. */
    oublier(tuile) {
        this.attente.delete(tuile);
        this.arrivent.delete(tuile);
        if (!this.enCours) return;
        if (this.enCours.partent.has(tuile)) { this.stats.interrompus++; this.terminer(); }
        this.enCours?.arrivent.delete(tuile);
    }
}
