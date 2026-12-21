/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * ============================================================================
 *  Soleil.js — position du soleil pour une date, une heure et un lieu
 *  Tegula – (c) 2025
 * ============================================================================
 *
 *  Algorithme NOAA (Solar Position Calculator), sans dépendance. Précision de
 *  l'ordre du centième de degré sur la période qui nous concerne, soit très
 *  au-delà du besoin : le ciel de Three.js ne distingue pas mieux que le degré.
 *
 *  N'est employé que pour les modèles GÉORÉFÉRENCÉS : ailleurs, la conversion
 *  dépose le modèle à l'équateur sur le méridien d'UTM 31N (voir « Mode
 *  local/none » dans CLAUDE.md), et un soleil calculé y serait faux avec
 *  l'aplomb d'un calcul — ce qui est pire qu'un curseur manifestement
 *  arbitraire.
 * ============================================================================
 */

const RAD = Math.PI / 180;
const DEG = 180 / Math.PI;

/**
 * Décalage horaire du LIEU, déduit de sa longitude.
 *
 * Pourquoi pas le fuseau du navigateur : il est celui de qui regarde, pas celui
 * du site. Un relevé grec consulté depuis Bordeaux serait éclairé à deux heures
 * près. La longitude, elle, appartient au modèle.
 *
 * ⚠️ CE N'EST PAS LE FUSEAU CIVIL. Il ignore les frontières politiques et
 * l'heure d'été : à Bordeaux il rend UTC+0 là où l'heure légale d'été est
 * UTC+2. L'heure saisie est donc l'heure SOLAIRE MOYENNE du lieu, celle où midi
 * tombe quand le soleil passe au méridien. C'est la seule définition qui ne
 * demande ni table de fuseaux ni règle de changement d'heure, et c'est aussi
 * celle qui a un sens physique pour lire un ensoleillement.
 */
export function decalageHoraire(lonDeg) {
    return Math.round(lonDeg / 15);
}

/**
 * Position du soleil.
 *
 * @param {number} annee, mois (1-12), jour
 * @param {number} heures, minutes — heure LOCALE du lieu, voir `decalageHoraire`
 * @param {number} latDeg, lonDeg — position du site, en degrés
 * @param {number} [decalage] — décalage UTC de l'heure saisie, en heures
 *          (fractions admises). Absent : heure solaire moyenne, voir
 *          `decalageHoraire`. Pour l'heure LÉGALE, passer `fuseauCivil(...).decalage`.
 * @returns {{elevation: number, azimut: number}} — hauteur au-dessus de
 *          l'horizon, et azimut GÉOGRAPHIQUE mesuré depuis le nord vers l'est.
 *          L'élévation peut être négative : le soleil est alors couché.
 */
export function positionSolaire(annee, mois, jour, heures, minutes, latDeg, lonDeg, decalage) {
    const tz = Number.isFinite(decalage) ? decalage : decalageHoraire(lonDeg);

    // ── Jour julien, à partir de l'instant UTC ────────────────────────────
    let a = annee, m = mois;
    if (m <= 2) { a -= 1; m += 12; }
    const A = Math.floor(a / 100);
    const B = 2 - A + Math.floor(A / 4);
    const jourFrac = jour + (heures - tz) / 24 + minutes / 1440;
    const jj = Math.floor(365.25 * (a + 4716)) + Math.floor(30.6001 * (m + 1))
             + jourFrac + B - 1524.5;

    const T = (jj - 2451545.0) / 36525.0;   // siècles juliens depuis J2000

    // ── Éléments orbitaux ─────────────────────────────────────────────────
    const L0 = (280.46646 + T * (36000.76983 + T * 0.0003032)) % 360;
    const M  = 357.52911 + T * (35999.05029 - 0.0001537 * T);
    const C  = Math.sin(M * RAD) * (1.914602 - T * (0.004817 + 0.000014 * T))
             + Math.sin(2 * M * RAD) * (0.019993 - 0.000101 * T)
             + Math.sin(3 * M * RAD) * 0.000289;
    const longVraie = L0 + C;
    const omega = 125.04 - 1934.136 * T;
    const longApp = longVraie - 0.00569 - 0.00478 * Math.sin(omega * RAD);

    const obliqMoy = 23 + (26 + (21.448 - T * (46.815 + T * (0.00059 - T * 0.001813))) / 60) / 60;
    const obliq = obliqMoy + 0.00256 * Math.cos(omega * RAD);

    const declinaison = Math.asin(Math.sin(obliq * RAD) * Math.sin(longApp * RAD)) * DEG;

    // ── Équation du temps, en minutes ─────────────────────────────────────
    const y = Math.tan(obliq / 2 * RAD) ** 2;
    const e = 0.016708634 - T * (0.000042037 + 0.0000001267 * T);
    const eqTemps = 4 * DEG * (
        y * Math.sin(2 * L0 * RAD)
        - 2 * e * Math.sin(M * RAD)
        + 4 * e * y * Math.sin(M * RAD) * Math.cos(2 * L0 * RAD)
        - 0.5 * y * y * Math.sin(4 * L0 * RAD)
        - 1.25 * e * e * Math.sin(2 * M * RAD)
    );

    // ── Angle horaire ─────────────────────────────────────────────────────
    const minutesLocales = heures * 60 + minutes;
    const tempsSolaireVrai = (minutesLocales + eqTemps + 4 * lonDeg - 60 * tz + 1440) % 1440;
    const angleHoraire = tempsSolaireVrai / 4 - 180;   // degrés, 0 au méridien

    // ── Hauteur et azimut ─────────────────────────────────────────────────
    const lat = latDeg * RAD, dec = declinaison * RAD, H = angleHoraire * RAD;
    const cosZenith = Math.sin(lat) * Math.sin(dec) + Math.cos(lat) * Math.cos(dec) * Math.cos(H);
    const zenith = Math.acos(Math.min(1, Math.max(-1, cosZenith)));
    const elevation = 90 - zenith * DEG;

    let azimut;
    const denom = Math.cos(lat) * Math.sin(zenith);
    if (Math.abs(denom) > 1e-6) {
        const c = Math.min(1, Math.max(-1, (Math.sin(lat) * Math.cos(zenith) - Math.sin(dec)) / denom));
        azimut = 180 - Math.acos(c) * DEG;
        if (angleHoraire > 0) azimut = -azimut;
    } else {
        // Soleil au zénith ou aux pôles : l'azimut n'est plus défini.
        azimut = latDeg > 0 ? 180 : 0;
    }
    azimut = (azimut + 360) % 360;

    return { elevation, azimut };
}

// ═══════════════════════════════════════════════════════════════════════════
//  HEURE LÉGALE DU LIEU
// ═══════════════════════════════════════════════════════════════════════════
//
//  L'utilisateur lit une horloge, pas un angle horaire : à Bordeaux en juillet,
//  « 14 h » est UTC+2, et non l'heure solaire moyenne (UTC+0). Le fuseau se
//  déduit de la POSITION du modèle, jamais du navigateur de qui regarde.
//
//  ⚠️ COUVERTURE VOLONTAIREMENT BORNÉE À L'EUROPE, par boîtes géographiques.
//  Une table de fuseaux mondiale (tz database) pèse plusieurs centaines de ko
//  et se périme ; le catalogue est européen. Hors des boîtes, on retombe sur
//  l'heure solaire moyenne et l'interface le DIT (`legal: false`), plutôt que
//  d'afficher une heure légale inventée.
//
//  ⚠️ Les frontières sont APPROCHÉES : à moins de quelques dizaines de
//  kilomètres d'une limite de fuseau (Portugal/Espagne, Hongrie/Roumanie,
//  Pologne/Ukraine…), l'heure peut être décalée d'une heure. Sans conséquence
//  pour un ensoleillement, ni en France métropolitaine, entièrement en UTC+1.

const dansBoite = (lat, lon, lat0, lat1, lon0, lon1) =>
    lat >= lat0 && lat <= lat1 && lon >= lon0 && lon <= lon1;

/**
 * Décalage UTC STANDARD (hors heure d'été) du lieu, pour l'Europe. `null` hors
 * de la zone couverte. Toute l'Europe couverte applique la règle d'été de
 * l'Union européenne.
 */
function fuseauEuropeen(lat, lon) {
    if (lat < 34.5 || lat > 71.5 || lon < -11.5 || lon > 40.5) return null;

    // ── Exclus d'emblée : sans heure d'été de l'UE, ou fuseau différent ────
    if (lat < 35.9 && lon < 14.0) return null;                 // Maroc, Afrique du Nord
    if (lat < 37.4 && lon >= -1.0 && lon < 12.0) return null;  // Algérie, Tunisie
    if (lat < 36.0 && lon >= 24.0 && lon < 32.0) return null;  // Crète et au-delà, Libye
    if (lon > 28.3 && lat >= 53) return null;                  // Russie, Biélorussie
    if (lon > 29.9 && lat < 45) return null;                   // Turquie, mer Noire

    // ── UTC+2 (EET) ────────────────────────────────────────────────────────
    // Finlande, pays baltes, Roumanie, Bulgarie, Grèce, Chypre, Ukraine ouest.
    if (lat >= 59.7 && lon >= 19.5 && lon <= 31.6 && (lat > 60.6 || lon < 28.2)) return 2;   // Finlande, Estonie
    if (dansBoite(lat, lon, 53.9, 59.7, 20.9, 28.2)) return 2;                                // Lettonie, Lituanie
    if (dansBoite(lat, lon, 43.6, 48.3, lat >= 46.5 ? 22.0 : 21.3, 29.8)) return 2;           // Roumanie, Moldavie
    if (dansBoite(lat, lon, 41.2, 44.3, 22.9, 28.7)) return 2;                                // Bulgarie
    if (dansBoite(lat, lon, 34.5, 41.8, lat < 40 ? 20.8 : 22.9, 29.7)) return 2;              // Grèce
    if (dansBoite(lat, lon, 34.5, 35.8, 32.0, 34.7)) return 2;                                // Chypre
    if (dansBoite(lat, lon, 47.8, 51.4, lat >= 49.5 ? 24.0 : 22.2, lat > 50 ? 38.0 : 40.2)) return 2; // Ukraine

    // ── UTC+0 (WET) ────────────────────────────────────────────────────────
    // Irlande, Royaume-Uni, Portugal continental (Madère et Açores exclues).
    if (lat >= 49.8 && lon <= -1.9) return 0;                                                 // Irlande, ouest de la Grande-Bretagne
    if (lat >= 50.0 && lon > -1.9 && lon <= 1.8 && (lon < 1.0 || lat >= 51.0)) return 0;      // sud et est de l'Angleterre
    if (lat >= 55.0 && lon > -1.9 && lon <= 1.8) return 0;                                    // Écosse, îles du Nord
    if (dansBoite(lat, lon, 36.9, 42.15, -9.6, -7.4)) return 0;                               // Portugal continental
    if (lon < -9.6 && lat < 60) return null;                                                  // Atlantique, Açores

    // ── UTC+1 (CET) ────────────────────────────────────────────────────────
    // France, Espagne (Galice comprise), Italie, Allemagne, Benelux, Suisse,
    // Autriche, Europe centrale, Balkans occidentaux, Scandinavie.
    if (lon >= -9.4 && lon <= 24.2) return 1;
    return null;
}

/** Dernier dimanche du mois (mois 1-12), en jour du mois. */
function dernierDimanche(annee, mois) {
    const dernier = new Date(Date.UTC(annee, mois, 0)).getUTCDate();       // jour 0 du mois suivant
    return dernier - new Date(Date.UTC(annee, mois - 1, dernier)).getUTCDay();
}

/**
 * Règle d'été de l'Union européenne : de 01:00 UTC le dernier dimanche de mars
 * à 01:00 UTC le dernier dimanche d'octobre.
 */
function heureEteUE(annee, instantUtc) {
    const debut = Date.UTC(annee, 2, dernierDimanche(annee, 3), 1, 0, 0);
    const fin   = Date.UTC(annee, 9, dernierDimanche(annee, 10), 1, 0, 0);
    return instantUtc >= debut && instantUtc < fin;
}

/**
 * Fuseau CIVIL du lieu pour une date et une heure locales.
 *
 * @returns {{decalage: number, legal: boolean, ete: boolean}}
 *   `decalage` , heures par rapport à UTC, à passer à `positionSolaire` ;
 *   `legal`    , vrai si c'est l'heure légale du lieu, faux si l'on est retombé
 *                sur l'heure solaire moyenne (hors zone couverte) ;
 *   `ete`      , vrai si l'heure d'été s'applique à cet instant.
 */
export function fuseauCivil(latDeg, lonDeg, annee, mois, jour, heures = 12, minutes = 0) {
    const standard = fuseauEuropeen(latDeg, lonDeg);
    if (standard === null) return { decalage: decalageHoraire(lonDeg), legal: false, ete: false };
    // L'heure saisie est celle qu'affiche l'horloge du lieu : on la ramène en UTC
    // avec le décalage STANDARD pour la comparer aux bornes de la règle d'été.
    // À l'heure du changement elle est ambiguë (3 h redevient 2 h) : on garde
    // l'heure d'été, première occurrence.
    const utcStandard = Date.UTC(annee, mois - 1, jour, heures, minutes) - standard * 3600000;
    const ete = heureEteUE(annee, utcStandard);
    return { decalage: standard + (ete ? 1 : 0), legal: true, ete };
}

/**
 * Convertit un azimut GÉOGRAPHIQUE en azimut du CIEL de Three.js.
 *
 * ⚠️ LES DEUX NE COÏNCIDENT PAS, et s'en remettre à l'intuition donnerait un
 * soleil plausible et faux. La correspondance se dérive du code, elle n'est pas
 * une convention qu'on choisit :
 *
 *   1. Après passage en ENU, la scène est orientée par
 *      `enuMatrixFromLatLon` → `makeBasis(east, north, up)`, donc
 *      **X = Est, Y = Nord, Z = Haut**.
 *   2. Le ciel travaille dans un repère Y-up interne, et son shader y ramène
 *      les positions du monde par `rotationFix = makeRotationX(-π/2)`, qui
 *      envoie `(x, y, z)` sur `(x, z, −y)`. Donc **interne +Z = scène −Y = Sud**
 *      et **interne +X = scène +X = Est**.
 *
 *      ⚠️ CETTE ROTATION NE PEUT PAS VIVRE DANS LA TRANSFORMATION DE L'OBJET,
 * essayé et constaté faux le jour même : la boîte du ciel
 *      est un cube, donc invariante par une rotation de 90°, et géométrie et
 *      couleur tourneraient ENSEMBLE en s'annulant. Voir l'avertissement dans
 *      `TegulaSceneManager::enableSky`. Sous `SkyMesh` c'est `upUniform` qui
 *      porte la verticale, et la règle ci-dessous est la même.
 *   3. `setFromSphericalCoords(1, 90°−élévation, azimut)` place le soleil à
 *      l'horizontale sur `(sin azimut, cos azimut)` en `(interne X, interne Z)`,
 *      soit `(Est, Sud)`.
 *
 *   Un azimut géographique A pointe `(sin A, cos A)` en `(Est, Nord)`.
 *   L'identification donne `sin a = sin A` et `cos a = −cos A`, d'où :
 *
 *       azimut_ciel = 180 − azimut_géographique
 *
 * Vérification à faire à l'œil, une fois, contre la boussole : à midi solaire
 * dans l'hémisphère nord le soleil doit être plein SUD.
 */
export function azimutCiel(azimutGeographique) {
    return ((180 - azimutGeographique) % 360 + 360) % 360;
}

/**
 * Part de l'éclairement DIRECT qui parvient au sol, rapportée au zénith.
 *
 * C'est ce facteur qui fait qu'un soleil rasant éclaire faiblement : sa lumière
 * traverse bien plus d'atmosphère qu'à midi, et s'y éteint. Sans lui, un modèle
 * éclairé à 7 h du matin est aussi violemment éclairé qu'à 14 h, ce qui trahit
 * immédiatement la simulation.
 *
 * Deux formules classiques, l'une dans l'autre :
 *   1. masse d'air de KASTEN-YOUNG (1989), qui vaut 1 au zénith et ~38 à
 *      l'horizon. La formule naïve `1/sin(h)` diverge à l'horizon et devient
 *      fausse dès 10° ; celle-ci tient jusqu'à 0°.
 *   2. transmittance de MEINEL, `0,7^(AM^0,678)`, pour une atmosphère claire.
 *
 * Le résultat est divisé par sa valeur au zénith, de sorte que **1 corresponde
 * au soleil au plus haut** : l'intensité réglée par l'utilisateur garde ainsi
 * son sens de référence « plein soleil », au lieu d'être rabotée de 30 % même à
 * midi.
 *
 * Repères, à Bordeaux : 98 % au solstice d'été à midi, 81 % à 30°, 45 % à 10°,
 * 2 % à l'horizon.
 *
 * @param {number} elevationDeg — hauteur du soleil, en degrés
 * @returns {number} facteur dans [0, 1] ; 0 sous l'horizon
 */
export function transmittanceAtmospherique(elevationDeg) {
    if (elevationDeg <= 0) return 0;
    const h = Math.min(elevationDeg, 90);
    const masseAir = 1 / (Math.sin(h * RAD) + 0.50572 * Math.pow(h + 6.07995, -1.6364));
    // Le plafond n'est pas décoratif : la masse d'air de Kasten-Young vaut
    // 0,99971 au zénith exact et non 1, d'où une transmittance de 1,00007 qui
    // ferait dépasser de 0,007 % l'intensité réglée par l'utilisateur. Sans
    // effet visible, mais l'invariant « le réglage est un plafond » se tient
    // mieux ici qu'il ne se rattraperait chez chacun des appelants.
    const brut = Math.min(1, Math.pow(0.7, Math.pow(masseAir, 0.678) - 1));

    // ⚠️ EXTINCTION DES TROIS DERNIERS DEGRÉS, sans quoi la fonction TOMBE
    // brutalement de 2,15 % à zéro au passage de l'horizon : un palier visible
    // au coucher, et un raccord franc avec l'éclairage lunaire qui prend le
    // relais au même instant.
    //
    // Ce n'est pas un pansement : la formule de Meinel sous-estime largement
    // l'extinction près de l'horizon, là où s'ajoutent la réfraction, les
    // aérosols de basse couche et l'occultation par le relief. Un soleil
    // couchant s'éteint au point qu'on le regarde sans se protéger — c'est bien
    // qu'il ne reste pas à 2 % de sa valeur zénithale jusqu'au dernier instant.
    const u = Math.min(h / 3, 1);
    return brut * u * u * (3 - 2 * u);   // adoucissement de Hermite
}

/**
 * Part de la lumière DIFFUSE du ciel, rapportée au plein jour.
 *
 * ⚠️ NE SUIT PAS la même courbe que le direct, et les confondre donnerait une
 * scène noire dès que le soleil s'abaisse. Le ciel reste lumineux quand le
 * soleil est bas — c'est même lui qui éclaire seul, à ce moment-là — puis il
 * s'éteint progressivement pendant le crépuscule.
 *
 * Trois régimes :
 *   - au-dessus de l'horizon, une racine de `sin h` : elle décroît beaucoup plus
 *     lentement que la transmittance directe ;
 *   - entre 0° et −12° (crépuscules civil et nautique), une décroissance vers le
 *     plancher de nuit ;
 *   - au-delà, le plancher.
 *
 * ⚠️ LE PLANCHER DE NUIT EST UN ÉCART DÉLIBÉRÉ À LA PHYSIQUE, le seul de ce
 * fichier. Sans lune ni éclairage artificiel, la vraie réponse est « on ne voit
 * rien » ; un écran noir se lit comme une panne, pas comme une nuit. 6 % laisse
 * une silhouette lisible tout en étant sans ambiguïté nocturne.
 *
 * @param {number} elevationDeg — hauteur du soleil, en degrés
 * @returns {number} facteur dans [0,06, 1]
 */
export function facteurLumiereCiel(elevationDeg) {
    // ⚠️ 2 % ET NON 6 %, ET C'EST LE RAPPORT À `_CLAIR_DE_LUNE` QUI COMPTE.
    //
    // Mesuré sur « menhir » (dir=29, hemi=15) avec le couple d'origine 6 % / 3,5 % :
    // la lune ne dépassait l'ambiante que d'un facteur 1,09 au plus haut, donc
    // la scène restait PLATE — de la lumière, mais aucun modelé, ce qui se
    // décrit exactement comme « aucun éclairage lunaire ».
    //
    // Un ciel de nuit n'a pas de diffusion de Rayleigh à offrir : il est
    // presque noir, et c'est précisément ce qui rend le clair de lune si
    // directionnel. Un plancher généreux, transposé du jour, détruit ce qui
    // fait la nuit.
    // ⚠️ SE RELÈVE AVEC `_CLAIR_DE_LUNE`, JAMAIS SEUL. Les deux ne décident pas
    // de la même chose : la lune fait le niveau, ce plancher fait le CONTRASTE.
    // Laisser le plancher en arrière en éclaircissant la lune porterait le
    // rapport à 14 et noircirait complètement les faces à l'ombre — on gagnerait
    // en lumière ce qu'on perdrait en lisibilité, dans les creux justement.
    // Le rapport visé reste autour de 8.
    const PLANCHER = 0.09;
    if (elevationDeg >= 0) {
        const h = Math.min(elevationDeg, 90);
        // ⚠️ DÉPASSE 1 EN PLEIN JOUR, ET C'EST VOULU. La transmittance directe,
        // elle, est plafonnée à 1 parce que le réglage de l'utilisateur signifie
        // « plein soleil » et ne doit pas être dépassé. Le ciel n'a pas cette
        // contrainte : le réglage enregistré est une valeur MOYENNE, posée sans
        // heure ni saison, donc un ciel de midi doit légitimement l'excéder,
        // comme un ciel de fin d'après-midi passe en dessous.
        //
        // Coefficients relevés (0,15 + 0,85 → 0,25 + 1,00) : la
        // lumière diffuse était jugée globalement trop faible. Gain d'environ
        // 25 % à midi et 45 % à 20° de hauteur.
        return 0.25 + 1.00 * Math.sqrt(Math.sin(h * RAD));
    }
    if (elevationDeg <= -12) return PLANCHER;
    // Interpolation entre le niveau d'horizon et le plancher. La valeur de
    // départ est reprise de la branche de jour, elle ne se recopie pas : les
    // deux se sont désynchronisées une fois, laissant un saut à l'horizon.
    const auHorizon = 0.25;
    const u = -elevationDeg / 12;
    return auHorizon + (PLANCHER - auHorizon) * u;
}

/**
 * Éclairement DIFFUS horizontal d'un ciel clair, rapporté à sa valeur au zénith.
 *
 * Modèle de LIU et JORDAN (1960) : la transmittance diffuse vaut
 * `0,271 − 0,2939 τb`, où τb est la transmittance directe (ici celle de Meinel,
 * `0,7^(AM^0,678)`, déjà employée par `transmittanceAtmospherique`). Multipliée
 * par `sin h`, elle donne le diffus reçu par une surface horizontale.
 *
 * ⚠️ POURQUOI CETTE COURBE ET PAS `facteurLumiereCiel`. Celle-ci est calée à
 * l'œil et garde un ciel presque aussi lumineux soleil bas qu'à midi (60 % à 8°),
 * alors que le direct s'y effondre : l'ambiante devient dix fois plus forte que
 * le direct et les ombres portées disparaissent. Réel : à 8°, le diffus tombe à
 * 40 % de sa valeur de plein jour, et le direct sur un mur qui lui fait face
 * vaut une dizaine de fois le diffus. `facteurLumiereCiel` reste employée pour
 * le crépuscule et la nuit, où la physique donne un écran noir.
 *
 * @param {number} elevationDeg — hauteur du soleil, en degrés
 * @returns {number} facteur dans [0, 1]
 */
export function diffusHorizontalRelatif(elevationDeg) {
    if (elevationDeg <= 0) return 0;
    const dh = (h) => {
        const masse = 1 / (Math.sin(h * RAD) + 0.50572 * Math.pow(h + 6.07995, -1.6364));
        const tb = Math.pow(0.7, Math.pow(masse, 0.678));
        return Math.sin(h * RAD) * (0.271 - 0.2939 * tb);
    };
    return Math.min(dh(Math.min(elevationDeg, 90)) / dh(90), 1.2);
}

/**
 * Rapport diffus / direct horizontaux d'un ciel clair AU ZÉNITH :
 * `(0,271 − 0,2939·0,7) / 0,7`, soit un peu moins de 10 %. C'est la répartition
 * réelle d'un ciel dégagé, et elle est bien plus contrastée que celle qu'un
 * réglage à l'œil donne d'ordinaire (le menhir porte 2,5 de diffus pour 1 de direct).
 */
export const RAPPORT_DIFFUS_DIRECT_ZENITH = (0.271 - 0.2939 * 0.7) / 0.7;

/**
 * Effet d'une couverture nuageuse sur l'éclairage.
 *
 * Un ciel dégagé donne une lumière CRUE : presque tout l'éclairement vient du
 * disque solaire, donc d'une direction unique, d'où des ombres franches et des
 * contrastes durs. Sous un ciel couvert, la couche de nuages devient elle-même
 * la source : l'éclairement vient de tout le dôme, les ombres s'effacent, et le
 * niveau total baisse nettement.
 *
 * C'est bien le RAPPORT direct/diffus qui fait la différence perçue, pas le
 * seul niveau — un ciel couvert de midi reste lumineux, mais sans relief.
 * Rendre le nuage par une simple baisse d'intensité donnerait une scène sombre
 * et toujours aussi contrastée, c'est-à-dire un crépuscule, pas un temps gris.
 *
 * Ordres de grandeur retenus, cohérents avec les valeurs usuelles de l'éclairage
 * naturel : sous ciel dégagé le direct porte environ 85 % de l'éclairement
 * horizontal, sous couvert total il tombe à zéro et le diffus prend tout, pour
 * un éclairement global de l'ordre du tiers.
 *
 * @param {number} couverture — 0 = ciel dégagé, 1 = entièrement couvert
 * @returns {{direct: number, diffus: number, flouOmbre: number}} facteurs à
 *          appliquer à la directionnelle, à l'hémisphérique, et rayon de flou
 *          de l'ombre portée.
 */
export function facteursNuages(couverture) {
    // `Number(x) || 0` et non `?? 0` : le second laisse passer NaN, que
    // `parseFloat` rend sur un curseur vide ou mal formé. Un seul NaN ici
    // deviendrait une intensité NaN, donc une scène ÉTEINTE sans message.
    const c = Math.min(Math.max(Number(couverture) || 0, 0), 1);
    return {
        // Exposant supérieur à 1 : les premiers nuages voilent le soleil sans
        // l'éteindre, l'effondrement vient ensuite. Un rapport linéaire rendait
        // la première moitié du curseur trop brutale.
        direct: Math.pow(1 - c, 1.6),

        // Le diffus MONTE, il ne baisse pas : sous couvert, le ciel entier
        // éclaire, là où il ne fournissait qu'un appoint sous ciel bleu.
        diffus: 1 + 0.8 * c,

        // Le flou de l'ombre est le second signe visible du diffus, et il agit
        // même à mi-course, quand la directionnelle éclaire encore.
        // ⚠️ N'a d'effet qu'avec `PCFShadowMap`, celui du projet : `radius` est
        // IGNORÉ par `PCFSoftShadowMap`. Une bascule du type de carte d'ombre
        // désactiverait ce levier en silence.
        flouOmbre: 1 + 7 * c,
    };
}
