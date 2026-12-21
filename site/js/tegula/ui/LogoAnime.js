/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * Logo Tegula animé de l'écran de chargement.
 *
 * Rôle        : poser au centre du viewer le logo en trois calques vectoriels,
 *               dès l'ouverture de la fenêtre, puis le retirer en fondu quand le
 *               modèle apparaît. La coque le pose avant que le moteur de rendu
 *               existe ; l'écran de chargement du viewer le reprend ensuite par
 *               `LogoAnime.pour`, sans que l'animation reparte de zéro.
 * Pourquoi    : des animations CSS de `transform` et d'`opacity` sur des blocs
 *               HTML sont jouées par le compositeur du navigateur. Elles suivent
 *               le rythme de l'écran même quand le chargement du modèle occupe
 *               le fil principal.
 * Dépendances : css/core.css, section « Logo animé du chargement ».
 * Pièges      : ⚠️ un seul logo par conteneur : passer par `LogoAnime.pour`,
 *               jamais par `new`.
 *               ⚠️ on anime le <div> d'un calque, jamais le <path> : une forme à
 *               l'intérieur d'un SVG est redessinée par le fil principal.
 *               ⚠️ les tracés viennent du fichier du graphiste
 *               (SVG/SIMPLE/white.svg) : on ne les retouche pas à la main.
 */

// Cadre serré sur le dessin, dans les coordonnées du fichier d'origine.
const CADRE = '209.26 203.04 700.12 688.62';

// Translation commune aux trois formes dans le fichier d'origine.
const ORIGINE = 'translate(-86.91441,-73.323985)';

// Les trois formes, chacune avec sa propre translation.
const FORMES = [
    {
        nom: 't',
        decalage: 'translate(0,0)',
        trace: 'M 613.46541,803.63538 V 442.95191 a 12.191229,12.191229 132.02504 0 1 10.9275,-12.12555 L 777.799,414.83829 a 6.7251144,6.7251144 130.79364 0 0 6.02178,-6.97787 l -5.65571,-131.49587 c -162.8064,6.10969 -321.42657,4.42849 -476.33011,0 l -5.65571,131.49587 a 6.7251144,6.7251144 49.206361 0 0 6.02178,6.97787 l 153.40609,15.98807 a 12.191229,12.191229 47.974959 0 1 10.9275,12.12555 v 360.68347 c 51.3503,-2.93079 100.92745,-2.32336 146.93079,0 z',
    },
    {
        nom: 'moyenne',
        decalage: 'translate(130.45295,96.827802)',
        trace: 'M 613.46541,803.63538 V 442.95191 a 12.191229,12.191229 132.02504 0 1 10.9275,-12.12555 L 777.799,414.83829 a 6.7251144,6.7251144 130.79364 0 0 6.02178,-6.97787 l -5.65571,-131.49587 h -54.89812 l 2.79243,84.7044 a 5.6365562,5.6365562 130.81195 0 1 -4.9966,5.78617 l -157.66132,17.92961 a 12.306931,12.306931 131.75603 0 0 -10.91632,12.22811 v 350.94817 c -21.34195,-0.38866 -34.71481,-1.70107 -85.95052,1.65685 v 54.01752 c 51.3503,-2.93079 100.92745,-2.32336 146.93079,0 z',
    },
    {
        nom: 'petite',
        decalage: 'translate(255.37837,199.87819)',
        trace: 'M 613.46541,765.10584 V 442.95191 a 12.236314,12.236314 131.91988 0 1 10.92324,-12.16565 l 110.93151,-11.97312 a 6.26897,6.26897 128.57227 0 0 5.5535,-6.96366 l -5.18988,-44.21106 c -71.65119,6.06644 -104.66683,9.48711 -172.28128,17.1483 -6.02964,0.6832 -10.92676,6.15834 -10.93835,12.2261 l -0.70314,368.09302 c 29.06529,-1.21388 46.29201,-0.73654 61.7044,0 z',
    },
];

/** Durée du fondu de sortie, en millisecondes. */
const DUREE_SORTIE_MS = 300;

/** Fond du viewer posé sous le logo tant que le canevas n'est pas peint. */
const CLASSE_ATTENTE = 'tg-viewer-attente';

/** Le logo en place dans chaque conteneur, tant qu'il n'est pas retiré. */
const EN_PLACE = new WeakMap();

export class LogoAnime {

    /**
     * Le logo du conteneur : celui déjà en place, sinon un neuf.
     *
     * @param {HTMLElement} conteneur  bloc positionné qui porte le viewer
     * @returns {LogoAnime}
     */
    static pour(conteneur) {
        return EN_PLACE.get(conteneur) ?? new LogoAnime(conteneur);
    }

    /**
     * Retire le logo d'un conteneur, s'il en porte un.
     *
     * @param {HTMLElement} conteneur
     */
    static retirerDe(conteneur) {
        EN_PLACE.get(conteneur)?.retirer();
    }

    /**
     * @param {HTMLElement} conteneur  bloc positionné qui porte le canevas
     */
    constructor(conteneur) {
        this.element = document.createElement('div');
        this.element.className = 'tg-logo-anime';
        this.element.setAttribute('aria-hidden', 'true');

        for (const forme of FORMES) {
            this.element.appendChild(this._creerCalque(forme));
        }

        this.conteneur = conteneur;
        conteneur.appendChild(this.element);
        conteneur.classList.add(CLASSE_ATTENTE);
        EN_PLACE.set(conteneur, this);
    }

    /**
     * Un calque : un bloc HTML animé, qui contient une seule forme.
     *
     * @param {{nom: string, decalage: string, trace: string}} forme
     * @returns {HTMLDivElement}
     */
    _creerCalque(forme) {
        const calque = document.createElement('div');
        calque.className = `tg-logo-calque tg-logo-calque--${forme.nom}`;

        // Gabarit sûr : il n'assemble que les constantes de ce fichier.
        calque.innerHTML =
            `<svg viewBox="${CADRE}">`
            + `<g transform="${ORIGINE}">`
            + `<path transform="${forme.decalage}" d="${forme.trace}"/>`
            + '</g></svg>';

        return calque;
    }

    /**
     * Efface le logo en fondu puis le retire de la page. Sans effet au second
     * appel.
     */
    retirer() {
        const element = this.element;
        if (!element) return;
        this.element = null;

        EN_PLACE.delete(this.conteneur);
        this.conteneur.classList.remove(CLASSE_ATTENTE);

        element.classList.add('tg-logo-anime--sortie');

        // Un minuteur plutôt que `transitionend`, qui ne vient jamais quand le
        // bloc est masqué.
        setTimeout(() => element.remove(), DUREE_SORTIE_MS);
    }
}
