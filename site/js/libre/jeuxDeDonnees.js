/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * ============================================================================
 *  libre/jeuxDeDonnees.js , les modèles proposés par la démonstration
 * ============================================================================
 *
 *  Rôle : la liste affichée par la page. Chaque modèle est lu par le navigateur
 *  directement chez celui qui le publie : la page n'en héberge aucun.
 *
 *  Un jeu porte :
 *    - `id`           son nom dans l'adresse de la page (`?jeu=…`) ;
 *    - `titre`, `lieu`, `description`  { fr, en } ;
 *    - `format`       `3D Tiles` ou `GLB` ;
 *    - `descripteur`  ce que reçoit `TegulaViewer.charger` ;
 *    - `auteur`       l'attribution à afficher ;
 *    - `licence`      { nom, url } ;
 *    - `page`         la page de l'éditeur, ou null.
 *
 *  ⚠️ N'AJOUTER QU'UN JEU DONT LA LICENCE EST ÉCRITE PAR SON ÉDITEUR :
 *     « accessible sans mot de passe » n'est pas une licence. Sans licence
 *     publiée, il faut d'abord son accord écrit.
 *     L'attribution demandée se recopie dans `auteur`.
 *  ⚠️ Le serveur de l'éditeur doit autoriser les requêtes d'une autre origine
 *     (CORS), sans quoi le navigateur refuse les tuiles.
 *
 *  Dépendances : aucune.
 * ==========================================================================*/

/** Racine des modèles glTF d'exemple du groupe Khronos. */
const KHRONOS = 'https://raw.githubusercontent.com/KhronosGroup/glTF-Sample-Assets/main/Models';

/** Leur page de présentation. */
const KHRONOS_PAGE = 'https://github.com/KhronosGroup/glTF-Sample-Assets/tree/main/Models';

const CC0 = { nom: 'CC0 1.0', url: 'https://creativecommons.org/publicdomain/zero/1.0/' };
const CC_BY = { nom: 'CC BY 4.0', url: 'https://creativecommons.org/licenses/by/4.0/' };

/** Le descripteur d'un modèle Khronos : un GLB seul, posé sans géoréférencement. */
const glbKhronos = (nom) => ({
    source: `${KHRONOS}/${nom}/glTF-Binary/${nom}.glb`, georef: 'none', type: 'mesh',
});

/** Champ de vision vertical des vues de site, en degrés. */
const CHAMP = 50;

/**
 * La vue d'ouverture d'un site, dans le repère du modèle (X est, Y nord, Z haut,
 * en mètres depuis son centre), au format `camera` du descripteur. Sans elle, un
 * site s'ouvre en entier, donc de très loin.
 * ⚠️ Le cœur éloigne une caméra plus proche de sa cible que `minDistance`.
 */
const vueDeSite = ([px, py, pz], [cx, cy, cz]) => ({
    // `near` et `far` : valeurs de départ, le cœur les recale à chaque image.
    camera: { fov: CHAMP, near: 1, far: 50000, position: { x: px, y: py, z: pz } },
    controls: { type: 'MapControls', target: { x: cx, y: cy, z: cz } },
});

/**
 * L'exposition d'un site, au format `eclairage` du descripteur. L'éclairage du
 * cœur grandit avec le modèle : sur une ville, il brûle les couleurs.
 */
const exposition = (valeur) => ({ environnement: { exposition: valeur } });

/** Les jeux, dans l'ordre d'affichage. Le premier s'ouvre avec la page. */
export const JEUX = [
    {
        id: 'angkor-wat',
        titre: { fr: 'Angkor Vat', en: 'Angkor Wat' },
        lieu: { fr: 'Cambodge', en: 'Cambodia' },
        description: {
            fr: 'Le temple et ses douves, reconstruits à partir d\'images satellites.',
            en: 'The temple and its moat, reconstructed from satellite imagery.',
        },
        format: '3D Tiles',
        descripteur: {
            source: 'https://storage.googleapis.com/open-cogs/planet-stac/angkor-wat/3d-geofox.ai/3DTiles/tileset.json',
            georef: 'global', type: 'mesh',
            camera: vueDeSite([-2140, -2794, 1529], [-3, -2794, 32]),
            eclairage: exposition(0.55),
        },
        auteur: 'Planet Labs PBC, Geofox.ai',
        licence: CC_BY,
        page: 'https://www.planet.com/data/stac/browser/open-skysat-data/angkor-wat/catalog.json',
    },
    {
        id: 'soest',
        titre: { fr: 'Soest, la ville entière', en: 'Soest, the whole town' },
        lieu: { fr: 'Allemagne', en: 'Germany' },
        description: {
            fr: 'Relevé aérien de 2023 : un maillage massif, chargé au fil de la visite.',
            en: 'A 2023 aerial survey: a massive mesh, streamed as you explore.',
        },
        format: '3D Tiles',
        descripteur: {
            source: 'https://soest.virtualcitymap.de/datasource-data/HOSTING-Soest/3D-Mesh_2023/tileset.json',
            georef: 'global', type: 'mesh',
            camera: vueDeSite([1469, -1863, 854], [2026, -334, -11]),
            eclairage: exposition(0.3),
        },
        auteur: 'Stadt Soest',
        licence: { nom: 'dl-de/zero-2-0', url: 'https://www.govdata.de/dl-de/zero-2-0' },
        page: 'https://soest.virtualcitymap.de/',
    },
    {
        id: 'echecs',
        titre: { fr: 'Jeu d\'échecs', en: 'Chess set' },
        lieu: { fr: 'Objet', en: 'Object' },
        description: {
            fr: 'Marbre, laiton et verre : quinze matières PBR.',
            en: 'Marble, brass and glass: fifteen PBR materials.',
        },
        format: 'GLB',
        descripteur: glbKhronos('ABeautifulGame'),
        auteur: 'MaterialX Project, ASWF (glTF : Ed Mackey)',
        licence: CC_BY,
        page: `${KHRONOS_PAGE}/ABeautifulGame`,
    },
    {
        id: 'chambre-photographique',
        titre: { fr: 'Chambre photographique', en: 'Antique camera' },
        lieu: { fr: 'Objet', en: 'Object' },
        description: {
            fr: 'Bois verni, cuir et métal patiné.',
            en: 'Varnished wood, leather and aged metal.',
        },
        format: 'GLB',
        descripteur: glbKhronos('AntiqueCamera'),
        auteur: 'Maximillan Kamps, UX3D',
        licence: CC0,
        page: `${KHRONOS_PAGE}/AntiqueCamera`,
    },
    {
        id: 'montre',
        titre: { fr: 'Montre chronographe', en: 'Chronograph watch' },
        lieu: { fr: 'Objet', en: 'Object' },
        description: {
            fr: 'Métal doré, verre et bracelet souple.',
            en: 'Golden metal, glass and a flexible strap.',
        },
        format: 'GLB',
        descripteur: glbKhronos('ChronographWatch'),
        auteur: 'Eric Chadwick, Darmstadt Graphics Group',
        licence: CC_BY,
        page: `${KHRONOS_PAGE}/ChronographWatch`,
    },
    {
        id: 'barramundi',
        titre: { fr: 'Barramundi', en: 'Barramundi fish' },
        lieu: { fr: 'Objet', en: 'Object' },
        description: {
            fr: 'Écailles brillantes et nageoires fines.',
            en: 'Shiny scales and thin fins.',
        },
        format: 'GLB',
        descripteur: glbKhronos('BarramundiFish'),
        auteur: 'Microsoft',
        licence: CC0,
        page: `${KHRONOS_PAGE}/BarramundiFish`,
    },
];
