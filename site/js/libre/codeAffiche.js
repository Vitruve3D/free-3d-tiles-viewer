/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * ============================================================================
 *  libre/codeAffiche.js , le code d'un exemple, tel que la page le montre
 * ============================================================================
 *
 *  Rôle : à partir du fichier source d'un exemple (js/libre/exemples/), rendre
 *  le code à recopier. Ce qu'on lit est donc ce qui tourne ; seuls changent les
 *  détails propres à cette page :
 *    1. l'en-tête du fichier est retiré ;
 *    2. `texte('clé')` devient le texte lui-même, dans la langue du visiteur ;
 *    3. les chemins d'import pointent à côté du fichier ;
 *    4. le corps de `essayer` est sorti de sa fonction.
 *
 *  Fonction pure, sans navigateur : tests/coherence/paquet_libre.test.mjs.
 * ==========================================================================*/

/** Un texte écrit comme une chaîne JavaScript entre apostrophes. */
const enChaine = (s) => `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;

/**
 * @param {string} source              contenu du fichier d'exemple
 * @param {(cle: string) => string} texte  traducteur de la page
 * @returns {string}
 */
export function codeAffiche(source, texte) {
    let code = source.replace(/\r\n/g, '\n');

    // 1. Les blocs de commentaire du début (licence et rôle du fichier).
    code = code.replace(/^(\s*\/\*[\s\S]*?\*\/)+\s*/, '');

    // 2. Les textes de la page, et l'import qui les apportait.
    code = code.replace(/^import \{ texte \}.*\n/m, '');
    code = code.replace(/\btexte\('([\w.-]+)'\)/g, (_, cle) => enChaine(texte(cle)));

    // 3. Les widgets, rangés ici dans js/widgets/.
    code = code.replaceAll('../../widgets/', './');

    // 4. Le corps de la fonction, décalé de ses quatre espaces.
    code = code.replace(/export function essayer\(zone\) \{\n([\s\S]*)\n\}\s*$/, (_, corps) =>
        corps.replace(/^ {4}/gm, ''));

    return code.trim();
}
