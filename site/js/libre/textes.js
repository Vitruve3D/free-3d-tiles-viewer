/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * ============================================================================
 *  libre/textes.js , la langue de la page de démonstration
 * ============================================================================
 *
 *  Rôle : choisir la langue (français ou anglais), porter les textes de la page
 *  et brancher le traducteur du cœur (`shared/Traduction.js`), sans lequel le
 *  viewer afficherait ses clés à la place de ses textes.
 *
 *  La langue : `?lang=fr|en`, sinon celle du navigateur, sinon l'anglais.
 *
 *  Dépendances : js/tegula/shared/Traduction.js, libre/textesCoeur.js.
 *
 *  ⚠️ `brancherLesTextes()` s'appelle avant d'ouvrir un modèle : l'écran de
 *     chargement traduit ses textes dès sa création.
 * ==========================================================================*/

import { definirTraducteur } from '../tegula/shared/Traduction.js';
import { TEXTES_COEUR } from './textesCoeur.js';

/** Les textes propres à la page. */
const TEXTES_PAGE = {
    fr: {
        'page.accroche': 'Le viewer libre de modèles 3D massifs, au cœur de Tegula.',
        'page.modeles': 'Modèles',
        'page.adresse': 'Ouvrir une adresse…',
        'page.infos': 'Infos',
        'page.navigation': 'Navigation',
        'page.navigation.aide': 'Glisser pour tourner, clic droit pour déplacer, molette pour zoomer.',
        'page.navigation.aideTactile': 'Un doigt pour tourner, deux doigts pour déplacer et zoomer.',
        'page.reglages': 'Réglages',
        'page.tegula': 'Voir des relevés de Patrimoine sur Tegula',
        'page.code': 'Code source',
        'page.licenceCode': 'Code libre, Mozilla Public License 2.0. Chaque modèle est lu chez son éditeur, sous sa propre licence.',
        'page.langue': 'English',
        'page.widgets': 'Fenêtres et barres d\'outils',

        'infos.auteur': 'Source',
        'infos.licence': 'Licence',
        'infos.format': 'Format',
        'infos.page': 'Page de l\'éditeur',
        'infos.adresse': 'Adresse',
        'infos.licenceInconnue': 'À vérifier auprès de l\'éditeur',
        'infos.modelePersonnel': 'Modèle ouvert par son adresse',

        'vue.face': 'Vue de face',
        'vue.arriere': 'Vue arrière',
        'vue.gauche': 'Vue de gauche',
        'vue.droite': 'Vue de droite',
        'vue.dessus': 'Vue de dessus',
        'vue.recentrer': 'Recentrer (touche H)',
        'vue.pleinEcran': 'Plein écran',

        'adresse.titre': 'Ouvrir une adresse',
        'adresse.champ': 'Adresse d\'un tileset.json, d\'un fichier .glb ou .copc.laz',
        'adresse.georef': 'Position du modèle',
        'adresse.georef.global': 'Géoréférencé, sur le globe',
        'adresse.georef.local': 'Un site ou un bâtiment, en coordonnées locales',
        'adresse.georef.none': 'Un objet',
        'adresse.aide': 'Le serveur du modèle doit autoriser l\'accès depuis une autre page (CORS). Rien n\'est envoyé à Tegula.',
        'adresse.ouvrir': 'Ouvrir',

        'erreur.modele': 'Le modèle ne peut pas être ouvert. Son serveur ne répond pas, ou refuse l\'accès depuis cette page.',
        'erreur.lent': 'Le serveur du modèle tarde à répondre. Le chargement continue.',

        // Le cœur n'a pas de réglage de rugosité : l'aide du produit y renvoie.
        'reglages.hdri.aide': 'Les reflets apparaissent sur les matières lisses.',
    },
    en: {
        'page.accroche': 'The open viewer for massive 3D models, at the core of Tegula.',
        'page.modeles': 'Models',
        'page.adresse': 'Open an address…',
        'page.infos': 'Info',
        'page.navigation': 'Navigation',
        'page.navigation.aide': 'Drag to rotate, right-click to pan, scroll to zoom.',
        'page.navigation.aideTactile': 'One finger to rotate, two fingers to pan and zoom.',
        'page.reglages': 'Settings',
        'page.tegula': 'See heritage surveys on Tegula',
        'page.code': 'Source code',
        'page.licenceCode': 'Open code, Mozilla Public License 2.0. Each model is read from its publisher, under its own licence.',
        'page.langue': 'Français',
        'page.widgets': 'Windows and toolbars',

        'infos.auteur': 'Source',
        'infos.licence': 'Licence',
        'infos.format': 'Format',
        'infos.page': 'Publisher\'s page',
        'infos.adresse': 'Address',
        'infos.licenceInconnue': 'To be checked with the publisher',
        'infos.modelePersonnel': 'Model opened by its address',

        'vue.face': 'Front view',
        'vue.arriere': 'Back view',
        'vue.gauche': 'Left view',
        'vue.droite': 'Right view',
        'vue.dessus': 'Top view',
        'vue.recentrer': 'Recentre (H key)',
        'vue.pleinEcran': 'Full screen',

        'adresse.titre': 'Open an address',
        'adresse.champ': 'Address of a tileset.json, a .glb or a .copc.laz file',
        'adresse.georef': 'Model position',
        'adresse.georef.global': 'Georeferenced, on the globe',
        'adresse.georef.local': 'A site or building, in local coordinates',
        'adresse.georef.none': 'An object',
        'adresse.aide': 'The model\'s server must allow access from another page (CORS). Nothing is sent to Tegula.',
        'adresse.ouvrir': 'Open',

        'erreur.modele': 'The model cannot be opened. Its server is not responding, or refuses access from this page.',
        'erreur.lent': 'The model\'s server is slow to respond. Loading continues.',

        'reglages.hdri.aide': 'Reflections appear on smooth materials.',
    },
};

/** Séparateur des milliers par langue (espace simple en français). */
const MILLIERS = { fr: ' ', en: ',' };

/** La langue de la page, choisie une fois au chargement. */
export const LANGUE = (() => {
    const demandee = new URLSearchParams(location.search).get('lang');
    if (demandee in TEXTES_PAGE) return demandee;
    return (navigator.language || '').toLowerCase().startsWith('fr') ? 'fr' : 'en';
})();

/** Le dictionnaire courant ; un texte de la page l'emporte sur celui du cœur. */
const DICTIONNAIRE = { ...TEXTES_COEUR[LANGUE], ...TEXTES_PAGE[LANGUE] };

/**
 * Ajoute les textes propres à une autre page, avant `brancherLesTextes()`.
 * @param {{fr: object, en: object}} textes
 */
export function ajouterTextes(textes) {
    Object.assign(DICTIONNAIRE, textes[LANGUE]);
}

/**
 * Le texte d'une clé, paramètres `{nom}` remplacés ; la clé si elle est inconnue.
 * @param {string} cle
 * @param {object} [params]
 * @returns {string}
 */
export function texte(cle, params = {}) {
    let s = DICTIONNAIRE[cle] ?? cle;
    for (const [nom, valeur] of Object.entries(params)) s = s.replaceAll(`{${nom}}`, String(valeur));
    return s;
}

/**
 * Traduit les attributs `data-i18n` (texte) et `data-i18n-attr`
 * (`attribut:clé;…`) d'un fragment. Une clé inconnue laisse le texte en place.
 * @param {ParentNode} [racine]
 * @returns {ParentNode}
 */
export function traduireFragment(racine = document) {
    for (const el of racine.querySelectorAll('[data-i18n]')) {
        if (el.dataset.i18n in DICTIONNAIRE) el.textContent = texte(el.dataset.i18n);
    }
    for (const el of racine.querySelectorAll('[data-i18n-attr]')) {
        for (const paire of el.dataset.i18nAttr.split(';')) {
            const [attribut, cle] = paire.split(':').map((s) => s.trim());
            if (cle in DICTIONNAIRE) el.setAttribute(attribut, texte(cle));
        }
    }
    return racine;
}

/** Un entier avec ses milliers séparés (espace tous les trois chiffres depuis la droite). */
const formaterNombre = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, MILLIERS[LANGUE]);

/** Un nombre de pixels de texture, en mégapixels. */
const formaterPixels = (n) => (Number(n) > 0 ? `${formaterNombre(Math.round(Number(n) / 1e6))} Mpx` : '');

/** Branche le traducteur du cœur et traduit la page. */
export function brancherLesTextes() {
    definirTraducteur({ t: texte, traduire: traduireFragment, formaterNombre, formaterPixels });
    document.documentElement.lang = LANGUE;
    traduireFragment(document);

    // Un lien vers l'autre page du viewer libre garde la langue choisie.
    for (const lien of document.querySelectorAll('a[data-page]')) {
        lien.href = `${lien.dataset.page}?lang=${LANGUE}`;
    }
}
