/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * exemples/icones.js , les icônes des barres d'outils d'exemple
 *
 * Des SVG au trait, sur 24 unités, dans la couleur du bouton (`currentColor`).
 */

/** Enveloppe le tracé d'une icône. */
const icone = (trace) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor"
    stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${trace}</svg>`;

export const ICONES = {
    regle: icone('<path d="M4 16 16 4l4 4L8 20z"/><path d="m8 12 2 2M11 9l2 2M14 6l2 2"/>'),
    note: icone('<path d="M5 5h14v10H11l-4 4v-4H5z"/>'),
    photo: icone('<path d="M4 8h4l1.5-2h5L16 8h4v11H4z"/><circle cx="12" cy="13" r="3.2"/>'),
    plus: icone('<circle cx="12" cy="12" r="8"/><path d="M12 8.5v7M8.5 12h7"/>'),
    moins: icone('<circle cx="12" cy="12" r="8"/><path d="M8.5 12h7"/>'),
    partage: icone('<path d="M12 15V4M8 8l4-4 4 4M5 13v7h14v-7"/>'),
};
