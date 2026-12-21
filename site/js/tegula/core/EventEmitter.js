/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * ============================================================================
 *  TegulaEventEmitter - Système d’événements personnalisé
 *  Développé pour Tegula3D - © 2025 Tegula, Olivier Bigot
 * ============================================================================
 *  Description :
 *  --------------
 *  Classe légère permettant de gérer l’émission et l’écoute d’événements personnalisés
 *  entre les différents modules de l’écosystème Tegula3D.
 *
 *  Fonctionnalités :
 *   - Enregistrement de fonctions de rappel (`on`)
 *   - Suppression d’écouteurs (`off`, `removeAllListeners`)
 *   - Émission d’événements avec arguments (`emit`)
 *
 *  Auteur :
 *   Olivier Bigot, Tegula (https://www.vitruve.tech)
 *
 *  Licence : Mozilla Public License 2.0 (MPL-2.0), voir le fichier LICENSE.
 * ============================================================================
 */

class EventEmitter {
    constructor() {
        this.events = {};
    }

    on(event, listener) {
        if (!this.events[event]) {
            this.events[event] = [];
        }
        this.events[event].push(listener);
    }

    off(event, listener) {
        if (this.events[event]) {
            this.events[event] = this.events[event].filter(l => l !== listener);
        }
    }

    /**
     * Retire les écouteurs d'un événement, ou de TOUS si aucun n'est nommé.
     * Une émission en cours sert encore la liste qu'elle parcourt.
     *
     * @param {string} [event] nom de l'événement
     */
    removeAllListeners(event) {
        if (event === undefined) {
            this.events = {};
        } else {
            delete this.events[event];
        }
    }

    emit(event, ...args) {
        if (this.events[event]) {
            this.events[event].forEach(listener => listener(...args));
        }
    }
}

export default EventEmitter;
