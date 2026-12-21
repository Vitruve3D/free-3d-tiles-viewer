/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * ============================================================================
 *  Animation.js , animateur à temps maîtrisé
 * ============================================================================
 *
 *  Rôle
 *  ----
 *  Faire avancer des animations dans le temps : chaque animation reçoit, à
 *  chaque image, une progression accélérée de 0 à 1 et la traduit en pose,
 *  opacité, échelle… C'est le remplaçant de `gsap.to(proxy, {t: 1, …})`.
 *
 *  Le temps est une ENTRÉE, pas une lecture
 *  ----------------------------------------
 *  L'animateur ne lit jamais d'horloge. Son appelant lui dit de combien le
 *  temps avance :
 *    - `avancer(dtSecondes)` : un pas de durée connue. C'est ce qu'emploiera la
 *      production de séquences vidéo, avec `1 / images_par_seconde` ;
 *    - `tick(maintenantMs)` : l'usage interactif, branché sur la boucle de
 *      rendu. Il en déduit le pas et applique le lissage de décrochage.
 *  Même suite de pas, même suite de poses : une séquence est reproductible.
 *
 *  Lissage de décrochage
 *  ---------------------
 *  Après un trou de plus de 500 ms (onglet masqué, ramasse-miettes, tuiles qui
 *  se décodent), le pas compte pour 33 ms. Sans cela l'animation en cours
 *  « saute » à sa fin au lieu de reprendre là où elle en était. Ce sont les
 *  valeurs par défaut de GSAP (`lagSmoothing(500, 33)`), reprises pour garder
 *  le même ressenti.
 *
 *  Ce que cet animateur ne fait pas
 *  --------------------------------
 *  Il ne dessine rien et ne touche à aucune caméra : les rappels le font. Les
 *  rappels de caméra doivent appeler `controls.update()` à chaque image, sans
 *  quoi les contrôles réécrivent la pose depuis leur propre état.
 *
 *  Pièges
 *  ------
 *  ⚠️ `kill()` ne déclenche PAS `onComplete`, comme dans GSAP : une animation
 *  interrompue par le geste de l'utilisateur ne doit pas poser sa pose finale.
 *  ⚠️ L'animateur ne se réveille pas tout seul : si la boucle de rendu dort
 *  (veille, rendu à la demande), `reveil` est son moyen de la relancer.
 * ==========================================================================*/

import { accelerer } from './Interpolation.js';

/** Au-delà de ce trou entre deux images, on considère un décrochage. */
export const SEUIL_DECROCHAGE_MS = 500;

/** Durée comptée pour un pas qui a décroché. */
export const PAS_DECROCHAGE_MS = 33;

/**
 * Une animation en cours. Créée par `Animateur.animer`, jamais directement.
 */
export class Animation {
    /**
     * @param {object} options  voir `Animateur.animer`
     * @param {Animateur} proprietaire
     */
    constructor(options, proprietaire) {
        this._proprietaire = proprietaire;
        this._duree = Math.max(0, options.duree);
        this._delai = Math.max(0, options.delai ?? 0);
        this._courbe = options.ease ?? 'none';
        this._surMiseAJour = options.onUpdate ?? null;
        this._surFin = options.onComplete ?? null;

        // Temps écoulé depuis la création, délai compris, en secondes.
        this._ecoule = 0;
        this._tuee = false;
        this._terminee = false;

        // Une courbe inconnue doit échouer ICI, à la création, pas au premier
        // pas d'une animation dont personne ne verrait l'erreur.
        accelerer(this._courbe, 0);
    }

    /** `true` tant que l'animation joue ou attend son délai. */
    get active() {
        return !this._tuee && !this._terminee;
    }

    /** Interrompt l'animation sans appeler `onComplete`. */
    kill() {
        this._tuee = true;
    }

    /**
     * Avance de `dt` secondes. Rend `true` quand l'animation est finie ou
     * tuée, pour que l'animateur la retire.
     */
    _avancer(dt) {
        if (this._tuee) return true;

        this._ecoule += dt;
        const progressionLineaire = this._ecoule - this._delai;

        // Encore dans le délai : aucun rappel.
        if (progressionLineaire < 0) return false;

        const fini = this._duree === 0 || progressionLineaire >= this._duree;
        const t = fini ? 1 : progressionLineaire / this._duree;

        this._surMiseAJour?.(accelerer(this._courbe, t));

        if (fini && !this._tuee) {
            this._terminee = true;
            this._surFin?.();
        }
        return this._terminee || this._tuee;
    }
}

/**
 * Le moteur : tient la liste des animations actives et les fait avancer.
 */
export class Animateur {
    /**
     * @param {object} [options]
     * @param {Function} [options.reveil]  appelée à chaque nouvelle animation
     *        ET à chaque pas, pour demander un rendu à la boucle
     */
    constructor({ reveil = null } = {}) {
        this._reveil = reveil;
        this._animations = [];
        this._dernierTemps = null;
    }

    /** `true` s'il reste au moins une animation à jouer. */
    get actif() {
        return this._animations.length > 0;
    }

    /**
     * Lance une animation.
     *
     * @param {object} options
     * @param {number} options.duree         en secondes
     * @param {number} [options.delai=0]     attente avant de commencer, en secondes
     * @param {string} [options.ease='none'] courbe, au vocabulaire de GSAP
     * @param {Function} [options.onUpdate]  reçoit la progression ACCÉLÉRÉE (0 à 1)
     * @param {Function} [options.onComplete]  appelée après le dernier `onUpdate`
     * @returns {Animation}
     */
    animer(options) {
        const animation = new Animation(options, this);

        // Première animation après une pause : l'horloge repart de zéro, la
        // boucle de rendu a pu dormir entre-temps sans appeler `tick`.
        if (!this.actif) this._dernierTemps = null;

        this._animations.push(animation);
        this._reveil?.();
        return animation;
    }

    /** Interrompt toutes les animations, sans `onComplete`. */
    tuerTout() {
        for (const animation of this._animations) animation.kill();
        this._animations = [];
    }

    /**
     * Avance toutes les animations d'un pas connu.
     *
     * Un rappel qui lève une exception tue SON animation, laisse les autres
     * finir leur pas, puis l'exception est relancée : rien n'est avalé, et une
     * animation défaillante ne fige pas les voisines.
     *
     * @param {number} dtSecondes
     */
    avancer(dtSecondes) {
        // Copie : un rappel peut lancer ou tuer d'autres animations.
        const enCours = [...this._animations];
        let erreur = null;

        for (const animation of enCours) {
            try {
                animation._avancer(dtSecondes);
            } catch (e) {
                animation.kill();
                erreur ??= e;
            }
        }

        this._animations = this._animations.filter((a) => a.active);

        // Une animation qui avance change forcément quelque chose à l'écran
        // (pose, opacité, échelle) : on demande le rendu. Sans cela, une
        // animation qui ne bouge pas la caméra, comme le fondu du marqueur de
        // pivot, resterait figée tant que rien d'autre n'invalide l'image.
        if (enCours.length > 0) this._reveil?.();

        if (erreur) throw erreur;
    }

    /**
     * Usage interactif : déduit le pas de l'horloge de la boucle de rendu.
     *
     * Le premier appel après une période sans animation ne fait avancer de
     * rien : sans cela, le temps passé à ne rien animer compterait comme un
     * pas, et la nouvelle animation démarrerait déjà entamée.
     *
     * @param {number} maintenantMs  horloge monotone (`performance.now()`)
     */
    tick(maintenantMs) {
        if (!this.actif) {
            this._dernierTemps = null;
            return;
        }

        let pasMs = 0;
        if (this._dernierTemps !== null) {
            pasMs = maintenantMs - this._dernierTemps;
            if (pasMs > SEUIL_DECROCHAGE_MS) pasMs = PAS_DECROCHAGE_MS;
            if (pasMs < 0) pasMs = 0;
        }
        this._dernierTemps = maintenantMs;

        this.avancer(pasMs / 1000);
    }
}
