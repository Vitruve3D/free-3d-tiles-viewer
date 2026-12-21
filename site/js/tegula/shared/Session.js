/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * ============================================================================
 *  Session.js , jeton CSRF et détection du petit écran
 * ============================================================================
 *
 * Rôle : lire le cookie `csrftoken` pour les écritures de l'API, et dire si la fenêtre est celle d'un
 * mobile (largeur ≤ 768 px).
 *
 * Dépendances : le DOM (`document.cookie`, `window`).
 *
 * ==========================================================================*/


export function isMobile() {
    return window.matchMedia("(max-width: 768px)").matches;
}

/**
 * Jeton CSRF déposé par `/api/me/`, à passer en en-tête `X-CSRFToken` sur
 * toute écriture vers l'API.
 *
 * Les points d'écriture du catalogue ne sont PAS `csrf_exempt` : la protection
 * est réellement active et ce jeton est obligatoire.
 */
export function getCsrfToken() {
    return document.cookie
        .split(';')
        .find(c => c.trim().startsWith('csrftoken='))
        ?.split('=')[1] ?? '';
}
